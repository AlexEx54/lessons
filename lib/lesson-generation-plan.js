'use strict';

const {
  OPENROUTER_MODEL,
  applyLessonMetadataToSkeleton,
  generateLessonMetadata,
  generateStructuredSection,
  learnerProfileInstructions,
} = require('./ai-lesson-generator.js');
const { compileTemplate } = require('./lesson-templates/template-engine.js');
const { CONTROL_CATALOG } = require('./template-controls/index.js');

// A compiled template as steps for the generation runner and for recovery after a failure:
//
//   steps                        [{ key, name, needsModel }] in generation order
//   start(lesson)                → state
//   generate(key, state, model)  → model call result with `generated`
//   apply(key, state, generated) → next state; the lesson is `state.lesson`
//
// `model` carries the OpenRouter connection: apiKey, baseUrl, model, signal, onDelta.
// Steps without a model call are applied with an empty answer.

const METADATA_STEP = Object.freeze({ key: 'lessonMetadata', name: 'Lesson Metadata', needsModel: true });

function templatePlan(template, context) {
  const inputs = template.resolveInputs(context.inputs);
  const preamble = learnerProfileInstructions(context);
  const { wishes } = context;
  const names = new Map(template.steps.map(step => [step.key, step.name]));
  return {
    steps: [METADATA_STEP, ...template.steps],
    start: lesson => ({ lesson, variables: {} }),
    generate(key, state, model) {
      if (key === METADATA_STEP.key) {
        return generateLessonMetadata({
          ...model, topic: inputs.topic, ageGroup: context.ageGroup, level: context.level, wishes,
        });
      }
      return generateStructuredSection({
        ...model,
        ...template.request(key, { inputs, variables: state.variables, preamble, wishes }),
        sectionName: names.get(key),
        validate: generated => template.apply(key, state, generated),
      });
    },
    apply(key, state, generated) {
      if (key === METADATA_STEP.key) return { ...state, lesson: applyLessonMetadataToSkeleton(state.lesson, generated) };
      return template.apply(key, state, generated);
    },
  };
}

// `definition` is the template JSON: a draft's snapshot or a system template.
// `context`: inputs (values of the template's creation fields by name), ageGroup, level,
// wishes (the teacher's own words, may be empty).
function createGenerationPlan(definition, context) {
  return templatePlan(compileTemplate(definition, CONTROL_CATALOG), context);
}

// The values of the creation fields as the generation uses them; 400 when one is missing or too long.
function resolveTemplateInputs(definition, raw) {
  return compileTemplate(definition, CONTROL_CATALOG).resolveInputs(raw);
}

function createGenerationSkeleton(definition, topic, { ageGroup = '12-14', level = 'A2', model = OPENROUTER_MODEL } = {}) {
  const title = String(topic || '').trim();
  return compileTemplate(definition, CONTROL_CATALOG)
    .createSkeleton({ topic: title, title, level, ageGroup, generatedBy: `openrouter:${model}` });
}

// Synthetic mode and the template editor: every stage is built from the controls' sample data.
function createExampleLesson(definition, topic, { ageGroup = '12-14', level = 'A2', random = Math.random } = {}) {
  const template = compileTemplate(definition, CONTROL_CATALOG);
  const title = String(topic || '').trim();
  let state = {
    lesson: template.createSkeleton({ topic: title, title, level, ageGroup, generatedBy: 'synthetic' }),
    variables: {},
  };
  for (const step of template.steps) state = template.applyExample(step.key, state, { random });
  return state.lesson;
}

module.exports = { createExampleLesson, createGenerationPlan, createGenerationSkeleton, resolveTemplateInputs };
