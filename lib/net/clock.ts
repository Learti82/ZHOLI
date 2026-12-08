let offset = 0;

/** Host clock estimate (ms). Deadlines in the game state are in host time. */
export function hostNow(): number {
  return Date.now() + offset;
}

export function setHostClock(hostTime: number): void {
  offset = hostTime - Date.now();
}
