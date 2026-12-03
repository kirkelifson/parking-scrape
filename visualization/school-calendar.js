'use strict';

const ParkingSchoolCalendar = (() => {
  // UCF Academic Calendar: https://calendar.ucf.edu/json/{year}/{season}
  // "Classes Begin" through "Classes End", inclusive, in MM-DD order.
  // Spring/Fall use Session 1 (unlabelled in older feeds); Summer uses Session C.
  // All archive years (2016–2026) are covered. For new years, add the verified
  // term bounds and full-day breaks from the same feeds; until then, return null.
  const termsByYear = {
    2016: {spring: ['01-11', '04-26'], summer: ['05-16', '08-05'], fall: ['08-22', '12-03']},
    2017: {spring: ['01-09', '04-24'], summer: ['05-15', '08-04'], fall: ['08-21', '12-02']},
    2018: {spring: ['01-08', '04-23'], summer: ['05-14', '08-03'], fall: ['08-20', '12-01']},
    2019: {spring: ['01-07', '04-22'], summer: ['05-13', '08-02'], fall: ['08-26', '12-04']},
    2020: {spring: ['01-06', '04-20'], summer: ['05-11', '07-31'], fall: ['08-24', '12-04']},
    2021: {spring: ['01-11', '04-26'], summer: ['05-17', '08-07'], fall: ['08-23', '12-03']},
    2022: {spring: ['01-10', '04-25'], summer: ['05-16', '08-06'], fall: ['08-22', '12-02']},
    2023: {spring: ['01-09', '04-24'], summer: ['05-15', '08-04'], fall: ['08-21', '12-02']},
    2024: {spring: ['01-08', '04-22'], summer: ['05-13', '08-02'], fall: ['08-19', '11-26']},
    2025: {spring: ['01-06', '04-21'], summer: ['05-12', '08-01'], fall: ['08-18', '11-25']},
    2026: {spring: ['01-12', '04-27'], summer: ['05-13', '07-31'], fall: ['08-24', '12-03']},
  };

  // Full-day "no-classes" entries and holidays, including untagged Thanksgiving
  // Wednesdays marked "Classes not held". Ranges are inclusive. This day-level
  // proxy does not model partial-day closures or unscheduled weather closures.
  const daysOffByYear = {
    2016: ['01-18', ['03-07', '03-12'], '05-30', '07-04', '09-05', '11-11', ['11-24', '11-26']],
    2017: ['01-16', ['03-13', '03-18'], '05-29', '07-04', '09-04', '11-10', ['11-23', '11-25']],
    2018: ['01-15', ['03-12', '03-17'], '05-28', '07-04', '09-03', '11-12', ['11-22', '11-24']],
    2019: ['01-21', ['03-11', '03-16'], '05-27', '07-04', '09-02', '11-11', ['11-27', '11-30']],
    2020: [
      '01-20', ['03-09', '03-14'], '05-25', '07-03', '09-07', '11-11', ['11-25', '11-28'],
      // No in-person classes from March 16, throughout Summer C, and after Thanksgiving.
      // https://knightnews.com/2020/03/coronavirus-ucf-state-universities-to-move-to-remote-instruction/
      // https://communication.ucf.edu/resource/wp-content/uploads/sites/3/2020/04/Guidelines-for-Faculty-Teaching-Remotely-During-Summer-20202.pdf
      // https://registrar.ucf.edu/question/will-in-person-classes-exams-or-other-activities-occur-after-the-thanksgiving-break/
      ['03-16', '04-20'], ['05-11', '07-31'], ['11-30', '12-04'],
    ],
    2021: ['01-18', ['04-11', '04-18'], '05-31', '07-05', '09-06', '11-11', ['11-24', '11-27']],
    2022: ['01-17', ['03-06', '03-13'], '05-30', '07-04', '09-05', '11-11', ['11-23', '11-26']],
    2023: ['01-16', ['03-13', '03-19'], '05-29', '07-04', '09-04', '11-10', ['11-22', '11-25']],
    2024: ['01-15', ['03-18', '03-23'], '05-27', ['07-04', '07-05'], '09-02', '11-11', ['11-27', '11-30']],
    2025: ['01-20', ['03-17', '03-22'], '05-26', '07-04', '09-01', '11-11', ['11-26', '11-29']],
    2026: ['01-19', ['03-16', '03-21'], '05-25', '07-03', '09-07', '11-11', ['11-23', '11-27']],
  };

  function termAt(clock) {
    if (!Number.isFinite(clock)) return null;
    const date = new Date(clock * 1000);
    // Replay seconds encode Orlando wall time as if it were UTC.
    const weekday = date.getUTCDay();
    if (!(weekday >= 1 && weekday <= 5)) return null;
    const year = date.getUTCFullYear();
    const terms = termsByYear[year];
    if (!terms) return null;
    const day = date.toISOString().slice(5, 10);
    if (daysOffByYear[year]?.some(off => Array.isArray(off) ? off[0] <= day && day <= off[1] : off === day)) {
      return null;
    }
    for (const [term, [first, last]] of Object.entries(terms)) {
      if (first <= day && day <= last) return term;
    }
    return null;
  }

  return {termAt};
})();

if (typeof module !== 'undefined') module.exports = ParkingSchoolCalendar;
