let activeUserId: string | null = null;

export function setActiveMediaUser(userId: string | null) {
  activeUserId = userId;
}

export function screenshotDbName(): string {
  return activeUserId ? `applens-screenshots-${activeUserId}` : "applens-screenshots-anonymous";
}

export function videoDbName(): string {
  return activeUserId ? `applens-videos-${activeUserId}` : "applens-videos-anonymous";
}
