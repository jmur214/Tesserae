import { EgressGateway, SOURCES, type EgressOptions } from '@tesserae/sources';

/** The one way out of the process. Its allowlist is built from the source manifests and nothing else. */
export function createGateway(opts: EgressOptions = {}): EgressGateway {
  const gateway = new EgressGateway(opts);
  for (const s of SOURCES) {
    gateway.register(s.manifest, s.hostPolicies);
    if (s.manifest.lookup) gateway.markLookup(s.manifest.id);
  }
  return gateway;
}
