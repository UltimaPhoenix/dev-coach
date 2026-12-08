/* Shared relative-time formatter used by the lessons list and the lesson page. Every [data-ts]
   gets a relative label; when its cell is too narrow for the long form ("17 minutes ago") it
   switches to the compact one ("17m"), and it is re-evaluated after column drags and resizes. */
(function () {
  /* Minutes are elapsed time; "today", "yesterday" and the day counts are calendar days in the
     browser's timezone. For weeks the number is always spelled out — "last week" for something
     13 days old is a lie — and from two months on the relative label stops being useful at all:
     the date is printed instead ("July 27" within the current year, "July 27, 2025" for earlier
     years). */
  var rtfAuto = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  var rtfExact = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
  var COMPACT_BELOW = 120; // cell width (px) under which the compact form is used

  /* The number of the calendar day an instant falls on for the user: its year, month and day as
     the browser's timezone reads them (getFullYear, getMonth and getDate are local), counted on
     a ruler that has no clock changes. Date.UTC is only that ruler, nothing is converted to UTC:
     two instants on the same local day get the same number, the next day the next one. */
  function localDayNumber(date) {
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  }

  /* Calendar days, not 24-hour blocks: a lesson at 23:00 read at 08:00 the next morning is
     "yesterday", one at 00:30 read at 23:00 is "today", and a day of 23 or 25 hours (a clock
     change) is still one day. */
  function calendarDays(date, now) {
    return localDayNumber(now) - localDayNumber(date);
  }

  function parts(iso) {
    var date = new Date(iso);
    var now = new Date();
    var diffMs = now - date;
    var mins = Math.floor(diffMs / 60000);
    var days = calendarDays(date, now);
    /* Calendar months between the two dates by label: a July lesson seen in September is two
       months away, whatever the day of month — old enough to print the date. */
    var months = (now.getFullYear() - date.getFullYear()) * 12 + (now.getMonth() - date.getMonth());
    return { diffMs: diffMs, mins: mins, days: days, months: Math.max(0, months) };
  }

  function relativeTime(iso) {
    var p = parts(iso);
    if (p.diffMs < 0 || p.mins < 1) return 'just now';
    if (p.mins < 60)    return rtfAuto.format(-p.mins, 'minute');
    if (p.days === 0)   return 'today';
    if (p.days === 1)   return 'yesterday';
    if (p.days < 7)     return rtfAuto.format(-p.days, 'day');
    /* Weeks up to four, and to the end of the same month: November 20 read on December 3 is
       13 days, "1 week ago", not "1 month ago" because the month's name changed. */
    if (p.days < 28 || p.months < 1) return rtfExact.format(-Math.floor(p.days / 7), 'week');
    if (p.months < 2)   return rtfExact.format(-1, 'month');
    return absoluteDate(iso, 'long');
  }

  var monthDayLong = new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric' });
  var monthDayShort = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
  var monthDayYear = new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', year: 'numeric' });
  var monthYear = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' });

  /* Same year → "July 27" (compact: "Jul 27"); an earlier year → "July 27, 2025" (compact:
     "Jul 2025" — at that distance the year matters more than the day). */
  function absoluteDate(iso, style) {
    var date = new Date(iso);
    var sameYear = date.getFullYear() === new Date().getFullYear();
    if (style === 'long') return (sameYear ? monthDayLong : monthDayYear).format(date);
    return (sameYear ? monthDayShort : monthYear).format(date);
  }

  var weekdayShort = new Intl.DateTimeFormat('en', { weekday: 'short' });

  function weekdayDay(date) {
    return weekdayShort.format(date) + ' ' + date.getDate();
  }

  /* Compact: "17m" · "today" · "Mon 2" within the last week · "Sep 10" from a week on
     (the full date for earlier years). */
  function compactTime(iso) {
    var p = parts(iso);
    if (p.diffMs < 0 || p.mins < 1) return 'now';
    if (p.mins < 60)    return p.mins + 'm';
    if (p.days === 0)   return 'today';
    if (p.days < 7)     return weekdayDay(new Date(iso));
    return absoluteDate(iso, 'short');
  }

  function isNarrow(el) {
    var cell = el.closest('td, th');
    if (!cell) return false;
    var w = cell.getBoundingClientRect().width;
    return w > 0 && w < COMPACT_BELOW;
  }

  function applyRelativeTimes(root) {
    root.querySelectorAll('[data-ts]').forEach(function (el) {
      el.textContent = isNarrow(el) ? compactTime(el.dataset.ts) : relativeTime(el.dataset.ts);
    });
  }

  applyRelativeTimes(document);
  /* HTMX-swapped fragments (lesson rows, lesson meta) arrive with raw dates. */
  document.body.addEventListener('htmx:afterSettle', function () {
    applyRelativeTimes(document);
  });
  /* Column drags / resets (table-resize.js) and window resizes change the available width. */
  document.addEventListener('dc:columns-resized', function () {
    applyRelativeTimes(document);
  });
  var timer;
  globalThis.addEventListener('resize', function () {
    clearTimeout(timer);
    timer = setTimeout(function () { applyRelativeTimes(document); }, 150);
  });
})();
