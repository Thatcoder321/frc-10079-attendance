import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { subscribeSchedule } from '../lib/attendanceService';
import { DEFAULT_MEETING_SCHEDULE } from '../lib/dateUtils';
import type { MeetingSchedule } from '../types/attendance';

interface ScheduleContextValue {
  schedule: MeetingSchedule;
  loading: boolean;
}

const ScheduleContext = createContext<ScheduleContextValue>({
  schedule: DEFAULT_MEETING_SCHEDULE,
  loading: true,
});

export function ScheduleProvider({ children }: { children: ReactNode }) {
  const [schedule, setSchedule] = useState<MeetingSchedule>(DEFAULT_MEETING_SCHEDULE);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsub = subscribeSchedule((nextSchedule) => {
      setSchedule(nextSchedule);
      setLoading(false);
    });
    return unsub;
  }, []);

  return (
    <ScheduleContext.Provider value={{ schedule, loading }}>
      {children}
    </ScheduleContext.Provider>
  );
}

export function useSchedule() {
  return useContext(ScheduleContext);
}
