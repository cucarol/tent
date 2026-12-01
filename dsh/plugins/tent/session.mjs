import { createUserMessage } from "@deepseek-ai/dsh-llm";

export function tentSession(agent) {
  return { host: "dsh", id: agent.session.header.id };
}

export function tentMessage(text) {
  return createUserMessage({ content: [{ type: "text", text }], source: { kind: "tent" } });
}
