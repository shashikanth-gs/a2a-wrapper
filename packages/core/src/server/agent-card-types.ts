/**
 * @module server/agent-card-types
 *
 * Core's own description of an agent card (the A2A v1.0 shape, as served at
 * `/.well-known/agent-card.json`), so that nothing public depends on the types
 * of the protocol SDK. Plain data: it names no SDK type.
 */

/** One protocol binding the agent is reachable on. */
export interface AgentInterface {
  url: string;
  protocolBinding: string;
  tenant: string;
  protocolVersion: string;
}

export interface AgentProvider {
  organization: string;
  url: string;
}

export interface AgentExtension {
  uri: string;
  description: string;
  required: boolean;
  params: { [key: string]: unknown } | undefined;
}

export interface AgentCapabilities {
  streaming?: boolean | undefined;
  pushNotifications?: boolean | undefined;
  extensions: AgentExtension[];
  extendedAgentCard?: boolean | undefined;
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
  examples: string[];
  inputModes: string[];
  outputModes: string[];
  securityRequirements: unknown[];
}

/** A JWS signature of the card (RFC 7515). */
export interface AgentCardSignature {
  protected: string;
  signature: string;
  header: { [key: string]: unknown } | undefined;
}

export interface AgentCard {
  name: string;
  description: string;
  supportedInterfaces: AgentInterface[];
  provider: AgentProvider | undefined;
  version: string;
  documentationUrl?: string | undefined;
  capabilities: AgentCapabilities;
  securitySchemes: { [name: string]: unknown };
  securityRequirements: unknown[];
  defaultInputModes: string[];
  defaultOutputModes: string[];
  skills: AgentSkill[];
  signatures: AgentCardSignature[];
  iconUrl?: string | undefined;
}
