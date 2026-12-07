import type { PropsWithChildren } from 'react';

export type TimePickerProps = PropsWithChildren<{ minute: number; onChange: (minute: number) => void }>;

export function TimePicker({ children }: TimePickerProps) {
  return <>{children}</>;
}
