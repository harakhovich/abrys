/** Builds the profile avatar initials from the first letters of the first two name parts. */
export function profileInitials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toLocaleUpperCase();
}