import { ProviderNotImplementedError } from "@/lib/errors";
import type {
  DiscoveredVideoCandidate,
  DiscoveryProvider,
  DiscoverySearchRequest,
  DiscoverySearchResult,
} from "@/modules/providers/discovery";
import { createDefaultProviderRegistry } from "@/modules/providers/registry";
import type { ProviderHealth, SourcePlatform } from "@/modules/providers/types";
import {
  emptyCapabilities,
  type Connector,
  type ConnectorCapabilities,
  type ConnectorOperation,
} from "@/modules/connectors/types";

/**
 * Adapts a platform's permitted-API DiscoveryProvider into the common Connector
 * interface (PRD SN-1), adding capability flags. Unsupported search returns an
 * empty result rather than throwing so the pipeline can continue across
 * platforms; unsupported single-item fetches fail loudly.
 */
export class DiscoveryBackedConnector implements Connector {
  public readonly platform: SourcePlatform;
  public readonly providerName: string;
  public readonly capabilities: ConnectorCapabilities;

  constructor(
    private readonly provider: DiscoveryProvider,
    capabilities: Partial<ConnectorCapabilities> = {},
  ) {
    this.platform = provider.platform;
    this.providerName = provider.name;
    this.capabilities = { ...emptyCapabilities(), ...capabilities };
  }

  supports(operation: ConnectorOperation): boolean {
    return this.capabilities[operation] === true;
  }

  async searchPosts(request: DiscoverySearchRequest): Promise<DiscoverySearchResult> {
    if (!this.supports("searchPosts")) {
      return { candidates: [], nextPageToken: null, quotaUnitsUsed: 0 };
    }
    return this.provider.searchVideos(request);
  }

  async fetchPost(url: string): Promise<DiscoveredVideoCandidate> {
    if (!this.supports("fetchPost")) {
      throw new ProviderNotImplementedError("fetchPost", this.providerName);
    }
    return this.provider.getVideoByUrl(url);
  }

  async healthCheck(): Promise<ProviderHealth> {
    return this.provider.healthCheck();
  }
}

/** Capability flags declared per platform, given each permitted API's limits. */
export const PLATFORM_CAPABILITIES: Record<SourcePlatform, Partial<ConnectorCapabilities>> = {
  // YouTube Data API supports keyword search and single-video lookup.
  youtube: { searchPosts: true, fetchPost: true },
  // Meta Instagram supports permitted hashtag search and oEmbed lookup.
  instagram: { searchPosts: true, fetchPost: true },
  // Meta Facebook exposes no public keyword search; URL intake only.
  facebook: { searchPosts: false, fetchPost: true },
  // Manual intake is not a connector-driven platform.
  manual: { searchPosts: false, fetchPost: false },
};

/** Build a connector for every registered discovery provider. */
export function createConnectorRegistry(): Map<SourcePlatform, Connector> {
  const providers = createDefaultProviderRegistry();
  const registry = new Map<SourcePlatform, Connector>();
  for (const platform of ["youtube", "instagram", "facebook"] as const) {
    registry.set(
      platform,
      new DiscoveryBackedConnector(
        providers.getDiscovery(platform),
        PLATFORM_CAPABILITIES[platform],
      ),
    );
  }
  return registry;
}

/** Look up the connector for a platform, or null when none is registered. */
export function getConnector(platform: SourcePlatform): Connector | null {
  return createConnectorRegistry().get(platform) ?? null;
}

export function listConnectors(): Connector[] {
  return Array.from(createConnectorRegistry().values());
}
