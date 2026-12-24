'use strict';

// How a stored lesson is presented on a card: the same for the library and for a teacher's own lessons.
const { ageLabel } = require('./learner-profile.js');
const { grammarTitle, seasonLabel } = require('./lesson-program.js');

// Goes among the selected columns of a lesson table, next to skills_json.
const STAGE_IDS_COLUMN = "(SELECT group_concat(json_extract(value, '$.id'), ' ') FROM json_each(content_json, '$.stages')) AS stage_ids";
// The lesson format follows from the template's signature stage; the first rule that matches wins.
const FORMATS = [
  { key: 'debate', label: 'Дебаты', stage: 'debate' },
  { key: 'situation', label: 'Ситуация', stage: 'mission' },
  { key: 'video', label: 'Видео', stage: 'watch-and-interact' },
  { key: 'reading', label: 'Чтение и аудио', stage: 'reading' },
];

function presentCard({ skills_json, stage_ids, ...row }) {
  const stages = stage_ids?.split(' ') ?? [];
  const format = FORMATS.find(rule => stages.includes(rule.stage));
  return {
    ...row, age_label: ageLabel(row.age), grammar_title: grammarTitle(row.grammar_point), season_label: seasonLabel(row.season),
    format: format?.key ?? null, format_label: format?.label ?? null, skills: JSON.parse(skills_json),
  };
}

module.exports = { STAGE_IDS_COLUMN, presentCard };
