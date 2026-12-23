export function predict(api, id, token, body) {
  return api("/matches/" + id + "/predictions", { method: "POST", token, body });
}
