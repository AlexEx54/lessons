(function initLessonTemplateEdits(root) {
  'use strict';

  // Edits of a template definition made by the template editor. They change the
  // definition in place: the editor works on its own copy and sends it to the server,
  // which checks the result. Runs in the browser and, for tests, in node.

  const Statics = root.LessonTemplateStatics
    || (typeof require === 'function' ? require('./lesson-template-statics.js') : null);
  if (!Statics) throw new Error('LessonTemplateEdits requires LessonTemplateStatics.');

  const CONTEXT_REFERENCE = /^\$(input|var)\.([a-z][A-Za-z0-9]*)$/;
  const PLACEHOLDER = /\{\{([a-z][A-Za-z0-9]*)\}\}/g;
  const CONTEXT_LABEL_MAX_LENGTH = 80;
  const INPUT_TITLE_MAX_LENGTH = 40;
  // What the lesson tells its stages beyond the topic, by the words instructions call it.
  const LESSON_DATA = Object.freeze({ grammar: /\bgrammar\b/i, vocabulary: /\bvocabulary\b/i });

  const flattenBlocks = blocks => blocks.flatMap(block => (block.kind === 'row' ? block.blocks : [block]));

  // The variables a block gives away: the outputs of a generated block by `port`, and the
  // fields for the AI of a static block that pass their text on, by `slot`.
  function blockExports(block) {
    const outputs = Object.entries(block.exports || {}).map(([port, variable]) => ({ variable, port }));
    const fields = Object.entries(block.kind === 'static' ? block.slots || {} : {})
      .filter(([, slot]) => slot?.export)
      .map(([slot, spec]) => ({ variable: spec.export, slot, type: 'text' }));
    return [...outputs, ...fields];
  }

  const exportedVariables = blocks => blocks.flatMap(block => blockExports(block).map(({ variable }) => variable));

  // Which block gives away each variable, and in which stage.
  function variableProducers(definition) {
    const producers = new Map();
    for (const stage of definition.stages) {
      for (const block of flattenBlocks(stage.blocks)) {
        for (const { variable, ...from } of blockExports(block)) producers.set(variable, { stage, block, ...from });
      }
    }
    return producers;
  }

  // The type of a variable: text for a field, the output's type for a control.
  const producerType = (producer, controls) => producer.type
    ?? controls.get(producer.block.control)?.outputs?.[producer.port]?.type;

  // The stage's context as a list, in prompt order. A reference the editor cannot read
  // keeps `source: null`: the server reports it.
  function contextLines(stage) {
    return Object.entries(stage.context || {}).map(([label, reference]) => {
      const match = CONTEXT_REFERENCE.exec(String(reference));
      return { label, reference, source: match?.[1] ?? null, name: match?.[2] ?? null };
    });
  }

  // Variables the stage's blocks read from other stages: the model sees them through
  // the context, and a static block's text waits for them there, so their lines must stay.
  function contextVariablesInUse(definition, stage) {
    const producers = variableProducers(definition);
    const used = new Set();
    for (const block of flattenBlocks(stage.blocks)) {
      for (const variable of blockReads(block, stage, producers)) {
        const producer = producers.get(variable);
        if (producer && producer.stage !== stage) used.add(variable);
      }
    }
    return used;
  }

  // Labels are part of the prompt, so they are English: `grammarTopic` → `Grammar topic`.
  function defaultContextLabel(name) {
    const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  function uniqueContextLabel(stage, base) {
    const taken = new Set(Object.keys(stage.context || {}));
    if (!taken.has(base)) return base;
    let number = 2;
    while (taken.has(`${base} ${number}`)) number += 1;
    return `${base} ${number}`;
  }

  // The lines are an object keyed by label, so a line is renamed by rebuilding the object
  // in the same order. A stage without lines has no context at all.
  function setContextLines(stage, lines) {
    if (lines.length === 0) delete stage.context;
    else stage.context = Object.fromEntries(lines.map(line => [line.label, line.reference]));
  }

  // Returns the problem with the new label, or null once the line is renamed.
  function renameContextLine(stage, index, label) {
    const lines = contextLines(stage);
    const trimmed = label.trim();
    if (!trimmed) return 'Подпись не может быть пустой.';
    if (lines.some((line, other) => other !== index && line.label === trimmed)) return 'Такая подпись уже есть.';
    lines[index].label = trimmed;
    setContextLines(stage, lines);
    return null;
  }

  // Adds `$input.<name>` or `$var.<name>` with a label made from the name; returns the label.
  function addContextLine(stage, source, name) {
    const label = uniqueContextLabel(stage, defaultContextLabel(name));
    stage.context = { ...stage.context, [label]: `$${source}.${name}` };
    return label;
  }

  function removeContextLine(stage, index) {
    setContextLines(stage, contextLines(stage).filter((_line, other) => other !== index));
  }

  // A new field is named from its English title, which the model sees: `Main character`
  // → `mainCharacter`, and a context line made from that name reads `Main character`
  // again. The name never changes later: context lines and fallbacks refer to it.
  function inputNameFromTitle(title) {
    const words = title.trim().split(/\s+/).map(word => word.toLowerCase());
    return words.map((word, index) => (index === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1))).join('');
  }

  // Returns the problem with the title of a new field, or null.
  function newInputProblem(definition, title) {
    const trimmed = title.trim();
    if (!trimmed) return 'Напишите название по-английски.';
    if (trimmed.length > INPUT_TITLE_MAX_LENGTH) return `Не длиннее ${INPUT_TITLE_MAX_LENGTH} символов.`;
    if (!/^[A-Za-z]+(?: +[A-Za-z]+)*$/.test(trimmed)) return 'Только латинские буквы и пробелы.';
    const name = inputNameFromTitle(trimmed);
    if (Object.hasOwn(definition.inputs, name)) return `Поле «${definition.inputs[name].label}» уже так называется.`;
    return null;
  }

  // Adds a required field at the end of the list; returns its name.
  function addInput(definition, title, label) {
    const name = inputNameFromTitle(title);
    definition.inputs = { ...definition.inputs, [name]: { label: label.trim() } };
    return name;
  }

  // What keeps a field in the template: the stages whose context passes it and the
  // fields that take its value when left empty.
  function inputReaders(definition, name) {
    return {
      stages: definition.stages
        .filter(stage => contextLines(stage).some(line => line.source === 'input' && line.name === name))
        .map(stage => stage.id),
      fallbacks: Object.keys(definition.inputs).filter(other => definition.inputs[other].fallback === name),
    };
  }

  // A field is set optional with what an empty one takes, or required again.
  function setInputOptional(input, optional, fallback) {
    if (optional) input.optional = true;
    else delete input.optional;
    if (optional && fallback) input.fallback = fallback;
    else delete input.fallback;
  }

  function removeInput(definition, name) {
    const { [name]: _removed, ...inputs } = definition.inputs;
    definition.inputs = inputs;
  }

  // Puts the item at `from` to index `to`; the others keep their order.
  function moveItem(list, from, to) {
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
  }

  // Stages run in data-flow order, so any order is valid; blocks move only within their
  // stage, where their links live.
  const moveStage = (definition, from, to) => moveItem(definition.stages, from, to);
  const moveBlock = (stage, from, to) => moveItem(stage.blocks, from, to);

  // «+ Этап»: a stage right after the stage at `after`, with all a stage needs but blocks.
  // Until it gets one the server lists it among the problems. Its context passes the
  // lesson topic, which every template has, and the grammar and the words of the lesson,
  // where there are any: a line too many does no harm, a missing one leaves the model
  // guessing. Returns the stage.
  function addStage(definition, after, controls) {
    const taken = new Set(definition.stages.map(stage => stage.id));
    let id = 'new-stage';
    for (let number = 2; taken.has(id); number += 1) id = `new-stage-${number}`;
    const stage = {
      id,
      title: 'New Stage',
      durationMinutes: 5,
      icon: 'sparkles',
      context: { [defaultContextLabel('topic')]: '$input.topic' },
      blocks: [],
    };
    definition.stages.splice(after + 1, 0, stage);
    for (const { source, name } of Object.values(lessonData(definition, stage, controls))) addContextLine(stage, source, name);
    return stage;
  }

  // `contextDropdown` → `context-dropdown`.
  const kebabCase = name => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

  // Ids of every block, rows and their parts too: a block id is unique in the template.
  function blockIds(definition) {
    return new Set(definition.stages.flatMap(stage => stage.blocks.flatMap(block => [
      block.id,
      ...(block.kind === 'row' ? block.blocks.map(part => part.id) : []),
    ])));
  }

  // `base`, `base2`, `base3`…: the first name `taken` lacks. Block ids put a dash before the number.
  function freeName(base, taken, separator = '') {
    if (!taken.has(base)) return base;
    let number = 2;
    while (taken.has(`${base}${separator}${number}`)) number += 1;
    return `${base}${separator}${number}`;
  }

  // Where a block at the end of `stage` may take its `input` from: blocks of earlier
  // stages that give away a variable of its type, the nearest first. None of its own
  // stage: the model writes the stage in one answer, so its variables are not there yet.
  // `controls` maps a control type to its description from /api/template-controls.
  function inputSources(definition, stage, input, controls) {
    const stageIndex = definition.stages.indexOf(stage);
    const sources = [];
    for (const [variable, producer] of variableProducers(definition)) {
      const index = definition.stages.indexOf(producer.stage);
      if (producerType(producer, controls) !== input.type || index >= stageIndex) continue;
      sources.push({
        variable,
        block: producer.block.id,
        stage: producer.stage.id,
        order: [index, flattenBlocks(producer.stage.blocks).indexOf(producer.block)],
      });
    }
    return sources
      .sort((a, b) => b.order[0] - a.order[0] || b.order[1] - a.order[1])
      .map(({ order, ...source }) => source);
  }

  // Where the stage may take what LESSON_DATA names: the grammar from the creation field
  // called so, the vocabulary from the nearest earlier stage that gives one away. What the
  // template does not have is left out.
  function lessonData(definition, stage, controls) {
    const grammar = Object.keys(definition.inputs).find(name => /grammar/i.test(name));
    const [vocabulary] = inputSources(definition, stage, { type: 'vocabulary' }, controls);
    return {
      ...(grammar && { grammar: { source: 'input', name: grammar } }),
      ...(vocabulary && { vocabulary: { source: 'var', name: vocabulary.variable } }),
    };
  }

  // Whether the model needs the grammar or the vocabulary of the lesson to write the block:
  // its instructions, or the rules of its fields, speak of it.
  function speaksOf(block, kind, controls) {
    if (block.kind === 'static') {
      return Object.values(block.slots || {}).some(slot => LESSON_DATA[kind].test(slot?.rule || ''));
    }
    const control = controls.get(block.control);
    return (kind === 'grammar' && Boolean(control?.usesGrammar))
      || LESSON_DATA[kind].test(block.instructions ?? control?.defaultInstructions ?? '');
  }

  // What the blocks of the stage speak of while its context does not pass it, though the
  // template has it: `{ kind, source, name, blocks }`. Only a guess from the words, so it is
  // a hint and never a problem. A stage that writes the vocabulary itself knows it.
  function missingLessonData(definition, stage, controls) {
    const producers = variableProducers(definition);
    const blocks = flattenBlocks(stage.blocks);
    const lines = contextLines(stage);
    const typeOf = name => producers.has(name) && producerType(producers.get(name), controls);
    const knows = {
      grammar: ({ name }) => lines.some(line => line.source === 'input' && line.name === name),
      vocabulary: () => lines.some(line => line.source === 'var' && typeOf(line.name) === 'vocabulary')
        || [...producers].some(([name, producer]) => producer.stage === stage && typeOf(name) === 'vocabulary'),
    };
    return Object.entries(lessonData(definition, stage, controls))
      .filter(([kind, source]) => !knows[kind](source))
      .map(([kind, source]) => ({ kind, ...source, blocks: blocks.filter(block => speaksOf(block, kind, controls)).map(block => block.id) }))
      .filter(({ blocks: speaking }) => speaking.length > 0);
  }

  // Everything the context of the stage may pass, creation fields first: `passed` tells
  // what it passes already.
  function contextSources(definition, stage) {
    const passed = new Set(contextLines(stage).map(line => line.reference));
    const elsewhere = [...variableProducers(definition)].filter(([, producer]) => producer.stage !== stage);
    return [
      ...Object.keys(definition.inputs).map(name => ({ source: 'input', name })),
      ...elsewhere.map(([name]) => ({ source: 'var', name })),
    ].map(item => ({ ...item, passed: passed.has(`$${item.source}.${item.name}`) }));
  }

  // What a block of the catalog gets once added at the end of the stage: for every input
  // the nearest source, and in the `context` the nearest source of every type its default
  // instructions speak about, where there is one. `entry` is the control's description.
  function plannedLinks(definition, stage, entry, controls) {
    const inputs = {};
    for (const [port, input] of Object.entries(entry.inputs || {})) {
      inputs[port] = inputSources(definition, stage, input, controls)[0] || null;
    }
    const context = (entry.contextTypes || [])
      .map(type => ({ type, source: inputSources(definition, stage, { type }, controls)[0] })).filter(({ source }) => source);
    return { inputs, context };
  }

  // «+ Блок»: a block of the catalog at the end of the stage. Its id comes from the stage
  // and the control or component type, each output gives away a variable named after the
  // port, answer fields the stage already holds get another name, and the links are those
  // of `plannedLinks`. A variable of an earlier stage gets a context line, as the model
  // needs it, and a task comes with its answer key. `entry` is the control's description,
  // or for a static block `{ kind: 'static', type, sample, aiFields }`. Returns the block and
  // `addedLines`, the labels of the context lines added.
  function addBlock(definition, stage, entry, controls) {
    const id = freeName(`${stage.id}-${kebabCase(entry.type)}`, blockIds(definition), '-');
    if (entry.kind === 'static') {
      const block = { id, kind: 'static', component: JSON.parse(JSON.stringify(entry.sample)) };
      // A text the AI writes in every lesson becomes a field of the stage, the sample's
      // text its example.
      const taken = answerNames(stage, controls);
      for (const [key, { name, rule }] of Object.entries(entry.aiFields || {})) {
        const free = freeName(name, taken);
        taken.add(free);
        block.slots = { ...block.slots, [free]: { rule, example: block.component[key] } };
        block.component[key] = `{{${free}}}`;
      }
      stage.blocks.push(block);
      return { block, addedLines: [] };
    }

    const block = { id, kind: entry.kind, control: entry.type };
    if (entry.kind === 'generated') {
      const taken = answerNames(stage, controls);
      const renamed = entry.fields.map(field => {
        const name = freeName(field, taken);
        taken.add(name);
        return [field, name];
      }).filter(([field, name]) => field !== name);
      if (renamed.length > 0) block.fields = Object.fromEntries(renamed);
      if (entry.answerKey && !entry.answerKey.off) block.answerKey = {};
    }
    const links = plannedLinks(definition, stage, entry, controls);
    const addedLines = [];
    const inputs = Object.entries(links.inputs).filter(([, source]) => source);
    if (inputs.length > 0) block.inputs = Object.fromEntries(inputs.map(([port, source]) => [port, source.variable]));
    for (const source of [...inputs.map(([, source]) => source), ...links.context.map(({ source }) => source)]) {
      const passed = contextLines(stage).some(line => line.source === 'var' && line.name === source.variable);
      if (!passed) addedLines.push(addContextLine(stage, 'var', source.variable));
    }
    const variables = new Set(variableProducers(definition).keys());
    const ports = Object.keys(entry.outputs || {});
    if (ports.length > 0) {
      block.exports = {};
      for (const port of ports) {
        block.exports[port] = freeName(port, variables);
        variables.add(block.exports[port]);
      }
    }
    stage.blocks.push(block);
    return { block, addedLines };
  }

  // What a block reads and gives away, worked out from the definition, so the links show
  // while the template has problems too. An input reads `variable` from the block `from`;
  // both are null while it is not connected, and `from` is null for a variable nobody
  // gives away. An output's readers are the blocks that read its variable (`port` null for
  // a static block that puts it in its text) and the stages whose context passes it.
  function blockLinks(definition, block, controls) {
    const control = controls.get(block.control);
    const producers = variableProducers(definition);
    const inputs = {};
    for (const [port, spec] of Object.entries(control?.inputs || {})) {
      const variable = block.inputs?.[port] ?? null;
      const producer = producers.get(variable);
      inputs[port] = {
        type: spec.type,
        variable,
        from: producer ? { block: producer.block.id, stage: producer.stage.id } : null,
      };
    }
    const exports = {};
    for (const { variable, port, slot, type } of blockExports(block)) {
      const readers = { blocks: [], stages: [] };
      for (const stage of definition.stages) {
        if (contextLines(stage).some(line => line.source === 'var' && line.name === variable)) readers.stages.push(stage.id);
        for (const reader of flattenBlocks(stage.blocks)) {
          for (const [readerPort, read] of Object.entries(reader.inputs || {})) {
            if (read === variable) readers.blocks.push({ block: reader.id, stage: stage.id, port: readerPort });
          }
          if (reader.kind === 'static' && blockReads(reader, stage, producers).includes(variable)) {
            readers.blocks.push({ block: reader.id, stage: stage.id, port: null });
          }
        }
      }
      exports[port ?? slot] = { variable, type: type ?? control?.outputs[port]?.type, readers };
    }
    return { inputs, exports };
  }

  // Connects the block's `port` to `variable`. A variable of an earlier stage gets a
  // context line, as the model needs it; the line of the variable read before goes once
  // no block of the stage reads it, while lines only the model reads stay. Returns the
  // labels of the lines added and removed.
  function setInputSource(definition, stage, block, port, variable) {
    const previous = block.inputs?.[port] ?? null;
    block.inputs = { ...block.inputs, [port]: variable };

    const producers = variableProducers(definition);
    const passes = name => contextLines(stage).some(line => line.source === 'var' && line.name === name);
    const addedLines = [];
    if (producers.get(variable)?.stage !== stage && !passes(variable)) {
      addedLines.push(addContextLine(stage, 'var', variable));
    }
    let removedLines = [];
    if (previous !== null && previous !== variable && passes(previous)
      && producers.get(previous)?.stage !== stage && !contextVariablesInUse(definition, stage).has(previous)) {
      const lines = contextLines(stage);
      removedLines = lines.filter(line => line.source === 'var' && line.name === previous).map(line => line.label);
      setContextLines(stage, lines.filter(line => !(line.source === 'var' && line.name === previous)));
    }
    return { addedLines, removedLines };
  }

  // `<block>.items[0].answer` → `<block>`.
  const slotSourceBlock = source => /^[a-z][a-z0-9-]*/.exec(String(source))?.[0];

  // The fields the static blocks of `stage` other than `except` describe: their names, in
  // stage order, to the block that describes each. The stage shares them: a static block
  // may use any of them in its texts without describing it.
  function stageFields(stage, except = null) {
    const owners = new Map();
    for (const block of flattenBlocks(stage.blocks)) {
      if (block === except || block.kind !== 'static') continue;
      for (const name of Object.keys(block.slots || {})) {
        if (!owners.has(name)) owners.set(name, block);
      }
    }
    return owners;
  }

  // The {{names}} a static block uses without describing them, with the block of `stage`
  // that describes each. A name no block describes is left out: the template check tells.
  function sharedFields(block, stage) {
    if (block.kind !== 'static') return [];
    const owners = stageFields(stage, block);
    return [...placeholders(block.component)]
      .filter(name => !block.slots?.[name] && owners.has(name))
      .map(name => ({ name, owner: owners.get(name) }));
  }

  // The blocks of `stage` a static block takes its fields from: those its slots copy
  // (`from`) and those that describe a field it shares.
  function fieldSources(block, stage) {
    if (block.kind !== 'static') return [];
    const sources = Object.values(block.slots || {}).map(slot => slot?.from).filter(Boolean).map(slotSourceBlock);
    return [...new Set([...sources, ...sharedFields(block, stage).map(({ owner }) => owner.id)])];
  }

  // The variables a block reads: the inputs of a generated block; for a static block, the
  // {{names}} that name a variable of the lesson rather than a field of its stage. The
  // server puts the variable's text there as it is: the lesson's picture, an opening scene.
  function blockReads(block, stage, producers) {
    if (block.kind !== 'static') return Object.values(block.inputs || {});
    const fields = stageFields(stage);
    return [...placeholders(block.component)].filter(name => producers.has(name) && !fields.has(name));
  }

  // Text variables a static block of `stage` may put in its text: those of earlier stages,
  // the nearest first, but for names the stage's fields take.
  function lessonVariables(definition, stage, controls) {
    const fields = stageFields(stage);
    return inputSources(definition, stage, { type: 'text' }, controls).filter(source => !fields.has(source.variable));
  }

  // Context lines follow the variables a static block puts in its text, once the text is
  // saved: a variable of another stage gets a line, as the stage waits for it and the
  // model writing the stage sees it; a variable the text dropped loses its line once no
  // block of the stage reads it, as when an input switches. `readBefore` is what the block
  // read before the change. Returns the labels of the lines added and removed.
  function syncReadLines(definition, stage, block, readBefore) {
    const producers = variableProducers(definition);
    const lines = contextLines(stage).filter(line => line.source === 'var');
    const passes = name => lines.some(line => line.name === name);
    const fromElsewhere = name => producers.get(name) && producers.get(name).stage !== stage;
    const read = blockReads(block, stage, producers);
    const addedLines = read.filter(name => fromElsewhere(name) && !passes(name))
      .map(name => addContextLine(stage, 'var', name));
    const inUse = contextVariablesInUse(definition, stage);
    const dropped = new Set(readBefore.filter(name => !read.includes(name) && fromElsewhere(name) && !inUse.has(name)));
    const removedLines = lines.filter(line => dropped.has(line.name)).map(line => line.label);
    if (removedLines.length > 0) {
      setContextLines(stage, contextLines(stage).filter(line => !(line.source === 'var' && dropped.has(line.name))));
    }
    return { addedLines, removedLines };
  }

  // A task's answer key is on or off; turned on, it starts with the defaults.
  function setAnswerKey(block, on) {
    if (on) block.answerKey = block.answerKey || {};
    else delete block.answerKey;
  }

  // A setting of the key (title, format, layout); undefined takes the default.
  function setAnswerKeySetting(block, key, value) {
    const answerKey = { ...block.answerKey };
    if (value === undefined) delete answerKey[key];
    else answerKey[key] = value;
    block.answerKey = answerKey;
  }

  // The title of a part of a key in several parts; an empty one takes the default.
  function setAnswerKeyPartTitle(block, part, title) {
    const titles = { ...block.answerKey.partTitles };
    if (title.trim()) titles[part] = title.trim();
    else delete titles[part];
    setAnswerKeySetting(block, 'partTitles', Object.keys(titles).length > 0 ? titles : undefined);
  }

  // What goes away with a block, a row or a stage (`target` is `{ block }` or `{ stage }`;
  // a row is a block). A deleted block takes its variables with it, and the loop goes on
  // until nothing else breaks:
  //   - a block that reads a gone variable goes: by its input or, a static block, in its text;
  //   - a static block whose slot reads a deleted block, or that uses a field of one, goes.
  // Then emptied rows and stages go, and context lines lose the gone variables.
  // The definition is not changed: `applyDeletion` does it once the user agrees.
  function deletionPlan(definition, target) {
    const entries = [];
    for (const stage of definition.stages) {
      for (const block of stage.blocks) {
        const parts = block.kind === 'row' ? block.blocks : [block];
        for (const part of parts) entries.push({ block: part, stage, row: block.kind === 'row' ? block : null });
      }
    }
    const deleted = new Set(entries
      .filter(({ block, stage, row }) => (target.stage
        ? stage.id === target.stage
        : block.id === target.block || row?.id === target.block))
      .map(({ block }) => block.id));

    const goneVariables = () => new Set(entries
      .filter(({ block }) => deleted.has(block.id))
      .flatMap(({ block }) => exportedVariables([block])));
    const producers = variableProducers(definition);
    const breaks = (block, stage, gone) => blockReads(block, stage, producers).some(variable => gone.has(variable))
      || fieldSources(block, stage).some(source => deleted.has(source));
    let grown = true;
    while (grown) {
      grown = false;
      const gone = goneVariables();
      for (const { block, stage } of entries) {
        if (deleted.has(block.id) || !breaks(block, stage, gone)) continue;
        deleted.add(block.id);
        grown = true;
      }
    }

    const gone = goneVariables();
    const kept = entries.filter(({ block }) => !deleted.has(block.id));
    const emptied = stage => entries.some(entry => entry.stage === stage)
      && !kept.some(entry => entry.stage === stage);
    const stages = definition.stages
      .filter(stage => stage.id === target.stage || emptied(stage))
      .map(stage => stage.id);
    const keptStages = definition.stages.filter(stage => !stages.includes(stage.id));
    return {
      target,
      blocks: entries.filter(({ block }) => deleted.has(block.id))
        .map(({ block, stage }) => ({ block: block.id, stage: stage.id })),
      stages,
      context: keptStages.flatMap(stage => contextLines(stage)
        .filter(line => line.source === 'var' && gone.has(line.name))
        .map(line => ({ stage: stage.id, label: line.label }))),
      emptiesTemplate: keptStages.length === 0,
    };
  }

  // Carries out a plan from `deletionPlan` on the same definition. A row left with one
  // part becomes that block: a row is there to put several blocks side by side.
  function applyDeletion(definition, plan) {
    const deleted = new Set(plan.blocks.map(entry => entry.block));
    definition.stages = definition.stages.filter(stage => !plan.stages.includes(stage.id));
    for (const stage of definition.stages) {
      stage.blocks = stage.blocks.flatMap(block => {
        if (block.kind !== 'row') return deleted.has(block.id) ? [] : [block];
        block.blocks = block.blocks.filter(part => !deleted.has(part.id));
        if (block.blocks.length > 1) return [block];
        return block.blocks;
      });
    }

    for (const stage of definition.stages) {
      const labels = new Set(plan.context.filter(line => line.stage === stage.id).map(line => line.label));
      if (labels.size > 0) setContextLines(stage, contextLines(stage).filter(line => !labels.has(line.label)));
    }
  }

  // Brings back `before`, an earlier copy of the definition `current`. A block that is the
  // same in both stays the same object: the editor open on it goes on.
  function restoreDefinition(current, before) {
    const blocks = new Map(current.stages.flatMap(stage => flattenBlocks(stage.blocks)).map(block => [block.id, block]));
    const kept = block => {
      const now = blocks.get(block.id);
      return JSON.stringify(now) === JSON.stringify(block) ? now : block;
    };
    const stages = before.stages.map(stage => ({
      ...stage,
      blocks: stage.blocks.map(block => (block.kind === 'row' ? { ...block, blocks: block.blocks.map(kept) } : kept(block))),
    }));
    return { ...before, stages };
  }

  // The stage's block or row `id` with every block it takes along: a row moves whole.
  function moving(definition, id) {
    for (const stage of definition.stages) {
      const index = stage.blocks.findIndex(block => block.id === id);
      if (index >= 0) return { stage, index, blocks: flattenBlocks([stage.blocks[index]]) };
    }
    throw new Error(`No block ${id} among the stage blocks.`);
  }

  // What keeps the block or row `id` out of the stage `targetId`, links within a row aside:
  //   - `builtFrom`: it is built from blocks of its stage (a slot's `from` or a field
  //     another block describes);
  //   - `usedBy`: blocks of its stage are built from it;
  //   - `input`: it reads a variable of a block of the target stage or a later one, by an
  //     input or in a static block's text: the model writes a stage in one answer;
  //   - `reader`: a block of the target stage or an earlier one reads its variable;
  //     `block` is null for a context line of an earlier stage.
  // `input` and `reader` carry the variable's `type`.
  // Stages run in data-flow order, but the editor keeps the links pointing down the list,
  // as its source picker does. An empty list means the block may go there.
  function moveBlockers(definition, id, targetId, controls) {
    const { stage: home, blocks } = moving(definition, id);
    const ids = new Set(blocks.map(block => block.id));
    const position = stageId => definition.stages.findIndex(stage => stage.id === stageId);
    const target = position(targetId);
    const blockers = [];

    const builtFrom = blocks.flatMap(block => fieldSources(block, home)).filter(source => !ids.has(source));
    if (builtFrom.length > 0) blockers.push({ kind: 'builtFrom', blocks: [...new Set(builtFrom)] });
    const usedBy = flattenBlocks(home.blocks)
      .filter(block => !ids.has(block.id))
      .filter(block => fieldSources(block, home).some(source => ids.has(source)))
      .map(block => block.id);
    if (usedBy.length > 0) blockers.push({ kind: 'usedBy', blocks: usedBy });

    const producers = variableProducers(definition);
    const typeOf = variable => producerType(producers.get(variable), controls);
    for (const block of blocks) {
      for (const variable of blockReads(block, home, producers)) {
        const producer = producers.get(variable);
        if (!producer || ids.has(producer.block.id)) continue;
        if (position(producer.stage.id) >= target) {
          blockers.push({ kind: 'input', block: producer.block.id, stage: producer.stage.id, type: typeOf(variable) });
        }
      }
    }

    const variables = new Set(exportedVariables(blocks));
    for (const stage of definition.stages) {
      const at = position(stage.id);
      let readByBlock = false;
      for (const reader of flattenBlocks(stage.blocks)) {
        if (ids.has(reader.id)) continue;
        for (const variable of blockReads(reader, stage, producers)) {
          if (!variables.has(variable)) continue;
          readByBlock = true;
          if (at <= target) blockers.push({ kind: 'reader', block: reader.id, stage: stage.id, type: typeOf(variable) });
        }
      }
      const passed = contextLines(stage).find(line => line.source === 'var' && variables.has(line.name));
      if (passed && !readByBlock && at < target) {
        blockers.push({ kind: 'reader', block: null, stage: stage.id, type: typeOf(passed.name) });
      }
    }
    return blockers;
  }

  // Puts `{{to}}` in place of `{{from}}` in every text of the component.
  function renamePlaceholder(value, from, to) {
    if (typeof value === 'string') return value.split(`{{${from}}}`).join(`{{${to}}}`);
    if (Array.isArray(value)) return value.map(item => renamePlaceholder(item, from, to));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renamePlaceholder(item, from, to)]));
    }
    return value;
  }

  // The moved blocks' answer names the target stage already holds get other ones: the
  // stage's answer is one flat object. A field for the AI is renamed in its text too, and
  // in the texts of the moved blocks that use it.
  function renameAnswerNames(blocks, target, controls) {
    const taken = answerNames(target, controls);
    for (const block of blocks) {
      if (block.kind === 'generated') {
        for (const field of controls.get(block.control)?.fields || []) {
          const name = block.fields?.[field] ?? field;
          const free = taken.has(name) ? freeName(name.replace(/\d+$/, ''), taken) : name;
          taken.add(free);
          if (free === name) continue;
          block.fields = { ...block.fields, [field]: free };
          if (free === field) delete block.fields[field];
          if (Object.keys(block.fields).length === 0) delete block.fields;
        }
      }
      for (const name of Object.keys(block.slots || {})) {
        if (!taken.has(name)) {
          taken.add(name);
          continue;
        }
        const free = newFieldName(target, controls, [...taken]);
        taken.add(free);
        const { [name]: slot, ...slots } = block.slots;
        block.slots = { ...slots, [free]: slot };
        // Moved blocks that use the field go on using it.
        for (const user of blocks) {
          if (user === block || (user.kind === 'static' && !user.slots?.[name])) {
            user.component = renamePlaceholder(user.component, name, free);
          }
        }
      }
    }
  }

  // Moves the block or row `id` to the end of the stage `targetId`, which `moveBlockers`
  // let it go to; its id and variables stay. Context lines follow the links it carries:
  // a stage reading a variable of another stage gets a line, a line on a variable of its
  // own stage goes, and the old stage loses a line only the moved block read, as when an
  // input switches. Returns the lines added and removed, as `{ stage, label }`.
  function moveToStage(definition, id, targetId, controls) {
    const { stage: home, index, blocks } = moving(definition, id);
    const target = definition.stages.find(stage => stage.id === targetId);
    const before = variableProducers(definition);
    const read = new Set(blocks.flatMap(block => blockReads(block, home, before)));
    const exported = exportedVariables(blocks);
    renameAnswerNames(blocks, target, controls);
    target.blocks.push(...home.blocks.splice(index, 1));

    const producers = variableProducers(definition);
    const addedLines = [];
    const removedLines = [];
    for (const stage of definition.stages) {
      for (const variable of new Set([...read, ...exported])) {
        const producer = producers.get(variable);
        if (!producer) continue;
        const lines = contextLines(stage);
        const passing = lines.filter(line => line.source === 'var' && line.name === variable);
        const readByBlock = flattenBlocks(stage.blocks).some(block => blockReads(block, stage, producers).includes(variable));
        const forsaken = stage === home && read.has(variable) && !readByBlock;
        if (passing.length > 0 && (producer.stage === stage || forsaken)) {
          setContextLines(stage, lines.filter(line => !passing.includes(line)));
          removedLines.push(...passing.map(line => ({ stage: stage.id, label: line.label })));
        } else if (passing.length === 0 && producer.stage !== stage && readByBlock) {
          addedLines.push({ stage: stage.id, label: addContextLine(stage, 'var', variable) });
        }
      }
    }
    return { addedLines, removedLines };
  }

  // Names of the {{slots}} found in the component's texts.
  function placeholders(value, names = new Set()) {
    if (typeof value === 'string') {
      for (const match of value.matchAll(PLACEHOLDER)) names.add(match[1]);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(item => placeholders(item, names));
    }
    return names;
  }

  // Teacher's Notes saves its own text apart from its sub-blocks: `retainedBlockIds` keeps
  // some of them, `blocks` gives new values of one (a `tip` of null takes the tip away),
  // `addedBlocks` go after the kept ones.
  function teacherNoteWith(note, { text, retainedBlockIds, blocks: updates = [], addedBlocks = [] }) {
    const next = { ...note };
    if (text) next.text = text;
    else if (text !== undefined) delete next.text;
    const blocks = (note.blocks || [])
      .filter(block => !retainedBlockIds || retainedBlockIds.includes(block.id))
      .map(block => {
        const update = updates.find(item => item.id === block.id);
        return update ? withoutEmptyTip({ ...block, ...update }) : block;
      })
      .concat(addedBlocks.map(block => withoutEmptyTip({ type: 'teacherNoteBlock', ...block })));
    if (blocks.length > 0) next.blocks = blocks;
    else delete next.blocks;
    return next;
  }

  function withoutEmptyTip({ tip, ...block }) {
    return tip ? { ...block, tip } : block;
  }

  // Puts what a component editor saves (`onSave(changes, id)`) into a static block. The
  // other editors send new values of the fields they edit, null or undefined for a field
  // to drop. The component's normalizer checks the result before the block changes; a
  // slot whose {{name}} is gone from the texts goes too, and a field for the AI inserted
  // into the open editor (`newSlots`) joins the block once its {{name}} is in the texts.
  // Returns the component.
  function applyStaticChanges(block, changes, newSlots = {}) {
    let component;
    if (block.component.type === 'teacherNote') {
      component = teacherNoteWith(block.component, changes);
    } else {
      component = { ...block.component };
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === undefined) delete component[key];
        else component[key] = value;
      }
    }
    Statics.checkStaticComponent({ ...component, id: block.id });
    block.component = component;
    const used = placeholders(component);
    const slots = { ...block.slots };
    for (const name of Object.keys(slots)) {
      if (!used.has(name)) delete slots[name];
    }
    for (const [name, slot] of Object.entries(newSlots)) {
      if (used.has(name) && !slots[name]) slots[name] = slot;
    }
    if (Object.keys(slots).length > 0) block.slots = slots;
    else delete block.slots;
    return component;
  }

  // A chrome key left out of the block takes the control's default: `undefined` removes it.
  function setChrome(block, key, value) {
    const chrome = { ...block.chrome };
    if (value === undefined) delete chrome[key];
    else chrome[key] = value;
    if (Object.keys(chrome).length > 0) block.chrome = chrome;
    else delete block.chrome;
  }

  // Puts what a component editor saves into the chrome of a generated block. `sample` is
  // the component the editor was opened on: only the values that differ from it are kept,
  // so the others go on following the control's defaults.
  function applyChromeChanges(block, sample, changes) {
    for (const [key, value] of Object.entries(changes)) {
      if (JSON.stringify(value) !== JSON.stringify(sample[key])) setChrome(block, key, value);
    }
  }

  // The fields of the stage's model answer, in display order, with the blocks that own
  // them: fields of its generated blocks and slots the model fills, which share one flat
  // answer object. `controls` maps a control type to `{ fields }`.
  function answerFields(stage, controls) {
    const fields = [];
    for (const block of flattenBlocks(stage.blocks)) {
      if (block.kind === 'generated') {
        for (const field of controls.get(block.control)?.fields || []) {
          fields.push({ name: block.fields?.[field] ?? field, block: block.id });
        }
      }
      for (const [name, slot] of Object.entries(block.slots || {})) {
        if (!slot?.from) fields.push({ name, block: block.id });
      }
    }
    return fields;
  }

  // Names taken in the stage: its answer fields and the slots copied from other blocks.
  function answerNames(stage, controls) {
    const names = new Set(answerFields(stage, controls).map(field => field.name));
    for (const block of flattenBlocks(stage.blocks)) Object.keys(block.slots || {}).forEach(name => names.add(name));
    return names;
  }

  // `aiField1`, `aiField2`…: the first name free in the stage and among `taken`.
  function newFieldName(stage, controls, taken = []) {
    const names = new Set([...answerNames(stage, controls), ...taken]);
    let number = 1;
    while (names.has(`aiField${number}`)) number += 1;
    return `aiField${number}`;
  }

  // A field put at the end of a Teacher's Notes text, for a note whose editor is closed.
  // A new field comes with its `slot`; one another block of the stage describes, without.
  function appendNoteField(block, name, slot) {
    const { text } = block.component;
    block.component = { ...block.component, text: text ? `${text}\n\n{{${name}}}` : `{{${name}}}` };
    if (slot) block.slots = { ...block.slots, [name]: slot };
  }

  const api = {
    CONTEXT_LABEL_MAX_LENGTH,
    INPUT_TITLE_MAX_LENGTH,
    flattenBlocks,
    blockExports,
    variableProducers,
    producerType,
    contextLines,
    contextVariablesInUse,
    defaultContextLabel,
    uniqueContextLabel,
    renameContextLine,
    addContextLine,
    removeContextLine,
    setContextLines,
    inputNameFromTitle,
    newInputProblem,
    addInput,
    inputReaders,
    setInputOptional,
    removeInput,
    moveStage,
    moveBlock,
    addStage,
    inputSources,
    missingLessonData,
    contextSources,
    plannedLinks,
    blockLinks,
    setInputSource,
    setAnswerKey,
    setAnswerKeySetting,
    setAnswerKeyPartTitle,
    addBlock,
    deletionPlan,
    applyDeletion,
    restoreDefinition,
    moveBlockers,
    moveToStage,
    applyStaticChanges,
    setChrome,
    applyChromeChanges,
    answerFields,
    newFieldName,
    appendNoteField,
    slotSourceBlock,
    stageFields,
    sharedFields,
    blockReads,
    lessonVariables,
    syncReadLines,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LessonTemplateEdits = api;
})(typeof window !== 'undefined' ? window : globalThis);
