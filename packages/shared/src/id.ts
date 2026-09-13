let counter = 0;

/**
 * Short, monotonic, collision-resistant-enough id for in-process entities.
 * Deliberately not a UUID: these ids never leave the device and never identify a user.
 */
export function createId(prefix: string): string {
  counter = (counter + 1) % 0xffff;
  return `${prefix}_${Date.now().toString(36)}_${counter.toString(36)}`;
}
