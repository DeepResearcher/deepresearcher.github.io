// The one SupportDesk Durable Object (support-desk.js), in the EU jurisdiction: the help chat's
// conversations and the counters for hourly and daily limits. No other imports, so code that the
// Node tests load can use it.
export function desk(env) {
  let namespace = env.SUPPORT;
  try {
    if (typeof namespace.jurisdiction === "function") namespace = namespace.jurisdiction("eu");
  } catch {
    namespace = env.SUPPORT;
  }
  return namespace.get(namespace.idFromName("desk"));
}
