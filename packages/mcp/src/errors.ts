/**
 * An error the AI is allowed to see. Its message is built only from fixed text
 * and safe values (car names, dates), never from internal errors.
 */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}
