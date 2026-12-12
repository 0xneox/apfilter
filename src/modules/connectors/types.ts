import type {
  DiscoveredVideoCandidate,
  DiscoverySearchRequest,
  DiscoverySearchResult,
} from "@/modules/providers/discovery";
import type { ProviderHealth, SourcePlatform } from "@/modules/providers/types";

/**
 * The operations a connector may support (PRD SN-1). Each platform declares
 * which of these it can do; callers must check `capabilities` before calling,
 * because a connector that does not support an operation returns an empty
 * result rather than throwing.
 */
export type ConnectorOperation =
  | "searchPosts"
  | "fetchPost"
  | "fetchAccount"
  | "fetchMedia"
  | "fetchComments";

export type ConnectorCapabilities = Record<ConnectorOperation, boolean>;

export const CONNECTOR_OPERATIONS: readonly ConnectorOperation[] = [
  "searchPosts",
  "fetchPost",
  "fetchAccount",
  "fetchMedia",
  "fetchComments",
];

/**
 * One connector per platform behind a common interface. It adapts the
 * platform's permitted API (the existing DiscoveryProvider) and advertises
 * which operations it can serve, so the pipeline can degrade gracefully and a
 * single platform can be paused without affecting the others.
 */
export interface Connector {
  readonly platform: SourcePlatform;
  /** Stable provider/connector identifier, e.g. "youtube-data-api-v3". */
  readonly providerName: string;
  readonly capabilities: ConnectorCapabilities;
  supports(operation: ConnectorOperation): boolean;
  searchPosts(request: DiscoverySearchRequest): Promise<DiscoverySearchResult>;
  fetchPost(url: string): Promise<DiscoveredVideoCandidate>;
  healthCheck(): Promise<ProviderHealth>;
}

const UNSUPPORTED_OPERATIONS: ConnectorCapabilities = {
  searchPosts: false,
  fetchPost: false,
  fetchAccount: false,
  fetchMedia: false,
  fetchComments: false,
};

/** An all-false capability set, used as a base for authors writing a connector. */
export function emptyCapabilities(): ConnectorCapabilities {
  return { ...UNSUPPORTED_OPERATIONS };
}
