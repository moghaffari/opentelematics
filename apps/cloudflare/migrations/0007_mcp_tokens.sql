-- MCP: token kinds. 'api' tokens use the REST API; 'ai' tokens work only on /api/mcp.
ALTER TABLE api_tokens ADD COLUMN kind TEXT NOT NULL DEFAULT 'api';
