import { useEffect, useState } from 'react';

const offset = 7 * 3600000;
const day = 86400000;

export function todayWib() {
  return new Date(Date.now() + offset).toISOString().slice(0, 10);
}

export function useTodayWib() {
  const [today, setToday] = useState(todayWib);
  useEffect(() => {
    let timer: number;
    function check() {
      window.clearTimeout(timer);
      setToday(todayWib());
      timer = window.setTimeout(check, day - ((Date.now() + offset) % day) + 100);
    }
    check();
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
    };
  }, []);
  return today;
}
