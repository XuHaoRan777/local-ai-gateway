// One connection budget for every modality; long-lived audio sockets on other
// connections must not consume the image worker's eight execution slots.
const occupied = new Map<string, string>();
export function reserve(id: string, connectionId: string, parallel: number) {
  if ([...occupied.values()].filter((x) => x === connectionId).length >= parallel) return false;
  occupied.set(id, connectionId);
  return true;
}
export function release(id: string) {
  occupied.delete(id);
}
