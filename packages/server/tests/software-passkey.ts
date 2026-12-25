import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url');
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest();

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;
const HAS_KEY = 0x40;

interface Overrides {
  origin?: string;
  rpId?: string;
  /** False when the device did not check a face, fingerprint or PIN. */
  userVerified?: boolean;
  counter?: number;
}

/** A passkey device in software: creates a P-256 passkey and signs challenges with it. */
export class SoftwarePasskey {
  readonly credentialId = randomBytes(16);
  private readonly privateKey: KeyObject;
  private readonly coseKey: Buffer;
  private userHandle = '';

  constructor(
    private readonly origin: string,
    private readonly rpId = new URL(origin).hostname,
  ) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' });
    this.coseKey = Buffer.concat([
      Buffer.from('a5010203262001215820', 'hex'),
      Buffer.from(jwk.x!, 'base64url'),
      Buffer.from('225820', 'hex'),
      Buffer.from(jwk.y!, 'base64url'),
    ]);
  }

  get id(): string {
    return b64(this.credentialId);
  }

  create(options: { challenge: string; user: { id: string } }, o: Overrides = {}) {
    this.userHandle = options.user.id;
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([
      this.authData(HAS_KEY, o),
      Buffer.alloc(16),
      idLength,
      this.credentialId,
      this.coseKey,
    ]);
    const attestationObject = Buffer.concat([
      Buffer.from([0xa3, 0x63]), Buffer.from('fmt'),
      Buffer.from([0x64]), Buffer.from('none'),
      Buffer.from([0x67]), Buffer.from('attStmt'), Buffer.from([0xa0]),
      Buffer.from([0x68]), Buffer.from('authData'), Buffer.from([0x58, authData.length]),
      authData,
    ]);
    return this.wrap({
      clientDataJSON: b64(this.clientData('webauthn.create', options.challenge, o)),
      attestationObject: b64(attestationObject),
      transports: ['internal'],
    });
  }

  get(options: { challenge: string }, o: Overrides & { userHandle?: string } = {}) {
    const clientData = this.clientData('webauthn.get', options.challenge, o);
    const authData = this.authData(0, o);
    return this.wrap({
      clientDataJSON: b64(clientData),
      authenticatorData: b64(authData),
      signature: b64(sign('sha256', Buffer.concat([authData, sha256(clientData)]), this.privateKey)),
      userHandle: o.userHandle ?? this.userHandle,
    });
  }

  private wrap<T>(response: T) {
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      clientExtensionResults: {},
      authenticatorAttachment: 'platform' as const,
      response,
    };
  }

  private clientData(type: string, challenge: string, o: Overrides): Buffer {
    return Buffer.from(
      JSON.stringify({ type, challenge, origin: o.origin ?? this.origin, crossOrigin: false }),
    );
  }

  private authData(extraFlags: number, o: Overrides): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(o.counter ?? 0);
    const flags = USER_PRESENT | (o.userVerified === false ? 0 : USER_VERIFIED) | extraFlags;
    return Buffer.concat([sha256(o.rpId ?? this.rpId), Buffer.from([flags]), counter]);
  }
}
