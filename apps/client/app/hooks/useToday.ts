import { useEffect, useState } from 'react';
import { startOfDay, startOfTomorrow } from 'date-fns';

const getToday = () => startOfDay(new Date()).getTime();

/** The start of today where the person is. It changes at midnight, also after the device slept. */
export const useToday = () => {
  const [today, setToday] = useState(getToday);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      setToday(getToday());
      timer = setTimeout(check, startOfTomorrow().getTime() - Date.now() + 1000);
    };
    check();
    // Timers stand still while a device sleeps.
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  return today;
};
