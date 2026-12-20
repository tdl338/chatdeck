// A question's deadline as time left plus the clock time, with the weekday when it is not today: "in 45 min (7:30 PM)", "in 2 days (Wed 7:30 PM)". Pure: the caller passes now.
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (d) => { const h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0"); return (h % 12 || 12) + ":" + m + " " + (h >= 12 ? "PM" : "AM"); };
export function deadlineLeft(deadline, now = Date.now()) {
  const d = new Date(deadline);
  if (isNaN(d)) return { past: false, text: "" };
  const ms = d.getTime() - now;
  if (ms <= 0) return { past: true, text: "deadline passed" };
  const min = Math.ceil(ms / 60000), today = new Date(now);
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  const at = (sameDay ? "" : DAYS[d.getDay()] + " ") + clock(d);
  const left = min < 60 ? "in " + min + " min" : min < 24 * 60 ? "in " + Math.floor(min / 60) + " h" + (min % 60 && min < 6 * 60 ? " " + (min % 60) + " min" : "") : "in " + Math.floor(min / 1440) + (Math.floor(min / 1440) === 1 ? " day" : " days");
  return { past: false, text: left + " (" + at + ")" };
}
/** T126: "unlocks Mon 21 Dec 9:00 AM (in 6 days)" for a locked task; "" once the time has come. */
export function unlockText(notBefore, now = Date.now()) {
  const d = new Date(notBefore);
  if (isNaN(d) || d.getTime() <= now) return "";
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  const left = deadlineLeft(notBefore, now).text.replace(/ \(.*\)$/, "");
  return "unlocks " + DAYS[d.getDay()] + " " + d.getDate() + " " + mon + " " + clock(d) + " (" + left + ")";
}
