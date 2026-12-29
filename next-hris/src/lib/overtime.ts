export function calculateOvertimeHours(checkIn: string | null, checkOut: string | Date | null): number | null {
  if (!checkIn || !checkOut) return null;
  const milliseconds = new Date(checkOut).getTime() - new Date(checkIn).getTime();
  if (milliseconds <= 0) return null;
  const workHours = Math.round((milliseconds / (1000 * 60 * 60)) * 100) / 100;
  return Math.round(workHours * 2 * 100) / 100;
}
