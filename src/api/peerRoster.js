import service from "@/utils/request";

export function getPeerRoster(projectId, signal) {
  return service.get(`/projects/${encodeURIComponent(projectId)}/peer-roster`, {
    handleErrorLocally: true,
    signal,
  });
}

export function savePeerRoster(projectId, payload, signal) {
  return service.put(`/projects/${encodeURIComponent(projectId)}/peer-roster`, payload, {
    handleErrorLocally: true,
    signal,
  });
}
