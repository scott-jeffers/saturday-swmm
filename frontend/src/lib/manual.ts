/** The EPA SWMM 5 manuals on saturday-swmm.com (built from manual/ in this repo). */
const BASE = 'https://saturday-swmm.com/manual/'
export const MANUAL = {
  home: BASE,
  inputFormat: `${BASE}users-manual/appendix-d/#d-2-input-file-format`,
  controls: `${BASE}users-manual/appendix-c/#control-rule-format`,
  errors: `${BASE}users-manual/appendix-e/`,
  running: `${BASE}users-manual/chapter-8/#8-1-setting-simulation-options`,
  results: `${BASE}users-manual/chapter-9/#9-1-viewing-a-status-report`,
  lid: `${BASE}water-quality-lid/chapter-6-low-impact-development-controls/`,
  rainfall: `${BASE}hydrology/chapter-2-meteorology/`,
  rainGages: `${BASE}users-manual/appendix-b/#b-1-rain-gage-properties`,
  climatology: `${BASE}users-manual/chapter-3/#3-3-1-climatology`,
}
