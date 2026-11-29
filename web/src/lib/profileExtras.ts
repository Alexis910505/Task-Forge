export function taskRefCode(taskId: string): string {
  return taskId.replace(/-/g, '').slice(-8).toUpperCase();
}
