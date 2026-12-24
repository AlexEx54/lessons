# Lesson components

Этот документ описывает компоненты, которые нейросеть может использовать при генерации `lesson-draft-v1`. Генератор возвращает только JSON: HTML и CSS внутри данных запрещены.

Каждая стадия урока содержит `content`: массив компонентов в порядке отображения. Если компонентов нет, используйте `null`.

Поведение Vocabulary в живом классе, общая модель состояния и синхронизация
описаны в [Синхронизации Vocabulary](class-session-vocabulary.md). Описания локального
состояния ниже относятся к просмотру черновика.

## Сохранение блока в черновике

Формы всех блоков сохраняются одинаково: `PATCH /api/lesson-drafts/:id/components/:type/:componentId`.
Урок учителя сохраняется так же, но по адресу `/api/teacher-lessons/:id/…`; своё видео в него загрузить нельзя.
Сервер проверяет владельца, статус review и что блок с таким id один, меняет блок и
возвращает весь черновик. Если правка не прошла проверку, в черновике не меняется ничего.

- `lib/lesson-edit-routes.js` — адреса, на которые сохраняет редактор: формы блоков, файлы,
  вопросы к видео и заметки. Где лежит урок, модуль не знает: хранилище ему передают.
- `lib/lesson-content-edits.js` — сами правки содержимого урока, без базы данных.
- `lib/lesson-component-edits.js` — таблица блоков: какие поля меняет форма и чем
  проверяется результат. Там же пометки для блоков с правилом: `fixedItems` (элементы
  нельзя добавлять, удалять и переставлять), `answerKey` (вместе с заданием обновляется
  карточка ключа), `merge` (правка собирается своей функцией).
- `lib/lesson-special-edits.js` — блоки, форма которых сложнее списка полей: заметки
  учителя, блок задания, Markdown-карточка и две текстовые панели.
- `assets/lesson-editor.js` — общий редактор: `formOptions(type)` даёт компоненту `onSave`,
  `onDirtyChange` и `onError`. Чей урок открыт, он не знает: адрес API и права ему передаёт
  страница — `assets/draft-editor.js` (черновик: публикация и генерация картинок) или
  `assets/my-lesson-editor.js` (урок учителя из «Моих материалов»).

Форма присылает все свои поля: пропущенное считается очищенным. `id`, `type` и поля,
которых нет в таблице, сервер не принимает во внимание. У сложных блоков и аудиоплеера
пропущенное необязательное поле остаётся прежним.

Чтобы у нового компонента появилась форма, нужны строка в таблице, строка
`имя: () => formOptions('имя')` в `componentOptions` и сама форма в компоненте: она
вызывает `onSave(changes, id)`, а после ответа перерисовывает себя сама.

Картинки, аудио и видео загружаются по своим адресам: это файлы, а не поля формы. Для блока
с картинками нужны строка в `PICTURE_BLOCKS` (где в блоке картинка) и адрес в `PICTURES`.

## Teacher’s Note

Teacher’s Note содержит подсказки, инструкции и готовые формулировки только для преподавателя.

Простой вариант с одним редактируемым текстом:

```json
{
  "type": "teacherNote",
  "id": "warm-up-teacher-note",
  "text": "- Не заставляйте ученика сразу строить длинные ответы.\n- Принимайте ответы словом или короткой фразой.\n\n**Say:** Welcome back!"
}
```

Составной вариант с неизменяемыми вложенными карточками:

```json
{
  "type": "teacherNote",
  "id": "target-vocabulary-teacher-note",
  "blocks": [{
    "type": "teacherNoteBlock",
    "id": "target-vocabulary-pronunciation-check",
    "title": "Pronunciation Check",
    "titleColor": "#6545F5",
    "icon": "audio",
    "text": "Use these dictionaries to check the pronunciation.",
    "tip": {
      "text": "Play the audio and have the student repeat."
    }
  }]
}
```

Поля:

- `type` — строго `teacherNote`.
- `id` — обязательный стабильный идентификатор в lowercase kebab-case, уникальный в пределах урока.
- `text` — опциональная строка с общим редактируемым содержимым заметки. Она
  отображается после `blocks`; пустое значение не передавайте.
- `blocks` — опциональный массив вложенных `teacherNoteBlock` в порядке отображения.
  В заметке должен присутствовать непустой `text`, хотя бы один блок или оба поля.

Поля вложенного `teacherNoteBlock`:

- `type` — строго `teacherNoteBlock`.
- `id` — обязательный уникальный внутри заметки lowercase kebab-case идентификатор.
- `title` — обязательный непустой заголовок без Markdown.
- `titleColor` — обязательный цвет заголовка и иконки в формате `#RRGGBB`.
- `icon` — строго `audio`, `chat` или `chatDots`.
- `text` — обязательный непустой текст с общим Markdown subset.
- `tip` — опциональный объект с обязательным непустым `text`. Интерфейс сам
  добавляет подпись `Tip:`, иконку лампочки и оформление.

В редакторе черновика администратор может изменять общий `text`, добавлять и удалять
вложенные блоки, а в каждом блоке менять заголовок, его цвет, иконку, текст и `tip`.
Новые блоки встают после существующих, порядок не меняется. Поля `type`, `id` и
интерфейсный заголовок `Teacher’s Notes` остаются неизменными.
Сохранённое содержимое нормализуется обратно в описанный ниже Markdown subset.

В `text` разрешён только следующий Markdown subset:

- `**текст**` — жирное выделение;
- `*текст*` — курсив;
- `{s}текст{/s}`, `{m}текст{/m}`, `{l}текст{/l}`, `{xl}текст{/xl}` — размер
  фрагмента (S / M / L / XL относительно базового размера блока);
- `{muted}текст{/muted}` — приглушённый текст;
- явно написанный веб-адрес (`https://example.com`, `www.example.com` или
  `example.com/path`) — автоматически отображается как внешняя ссылка;
- строки вида `- пункт` — маркированный список;
- строки вида `1. пункт` — нумерованный список; при сохранении номера нормализуются
  последовательно, начиная с единицы;
- пустая строка — разделитель абзацев или блоков.

Не используйте HTML, заголовки Markdown, именованные Markdown-ссылки вида
`[название](адрес)`, изображения, таблицы или вложенные списки. Для внешней заметки
не передавайте подпись, цвет или начальное состояние сворачивания: интерфейс добавляет
их самостоятельно, а заметка всегда открыта при первой отрисовке. Настройки
`titleColor` и `icon` относятся только к вложенным блокам.

## Markdown Card

`markdownCard` — нейтральная визуальная карточка с заголовком, иконкой и Markdown-содержимым.
Она используется для `Your turn!`, `Suggested answers`, `Vocabulary`, сравнений правил
и других блоков с таким же представлением. Карточка содержит либо один `text`, либо
от одной до трёх структурированных `sections`; смешивать два формата нельзя.

```json
{
  "type": "markdownCard",
  "id": "target-vocabulary-card",
  "title": "Vocabulary",
  "text": "1. **to hang out** — spend free time together\n2. **to chill out** — relax",
  "icon": "book",
  "accentColor": "#20A85B",
  "studentVisibility": "controlled"
}
```

Секционный вариант:

```json
{
  "type": "markdownCard",
  "id": "grammar-presentation-quick-rule",
  "title": "Quick Rule",
  "layout": "columns",
  "sections": [{
    "id": "used-to",
    "title": "USED TO",
    "text": "- **past habit** / state that is different now\n- **form:** subject + used to + base verb"
  }, {
    "id": "get-used-to",
    "title": "GET USED TO",
    "text": "- become comfortable with something new\n- **form:** get used to + noun / verb-ing"
  }],
  "icon": "bulb",
  "accentColor": "#6545F5",
  "studentVisibility": "always"
}
```

Поля:

- `type` — строго `markdownCard`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` — обязательный непустой заголовок без Markdown.
- `text` — обязательный непустой текст с тем же Markdown subset, что `teacherNote`,
  если карточка не использует `sections`.
- `sections` — альтернатива `text`: массив от 1 до 3 секций с уникальными kebab-case
  `id`, опциональными обычными `title` и непустым Markdown-текстом в `text`.
- `layout` — обязательное для секционной карточки значение `columns` или `stacked`.
  В узком интерфейсе колонки автоматически складываются вертикально.
- `icon` — строго `book`, `check`, `chat`, `bulb`, `key`, `pencil`, `lifeRing` или `trophy`.
- `headingSize` — опционально `default` или `large`. Режим `large` увеличивает
  основной заголовок до 16px, а заголовки секций до 14px, сохраняя визуальную
  иерархию. Значение задаётся в JSON и не редактируется администратором.
- `accentColor` — обязательный цвет заголовка, иконки и маркеров в формате `#RRGGBB`.
- `studentVisibility` — строго `always`, `controlled` или `teacherOnly`.

Для `controlled` преподавателю показывается локальная кнопка `Показать` / `Скрыть`.
Состояние не хранится в JSON и по умолчанию выключено. `always` не показывает кнопку
и предназначен для постоянного показа ученику; `teacherOnly` предназначен только
для преподавателя. В живом классе доступных стадий показ синхронизируется с учеником
и сохраняется в состоянии класса.

Администратор может редактировать `title`, `icon`, `accentColor`, `studentVisibility` и
содержимое выбранного формата. В секционной
карточке разрешено редактировать, добавлять, удалять и переставлять секции в пределах
лимита; существующие id остаются стабильными, новые создаёт интерфейс. `type`, id
карточки и `layout` после генерации неизменяемы. Карточка ключа, связанная с заданием,
отдельно не редактируется. Рамку и светлый фон интерфейс вычисляет из `accentColor`.

## Task Prompt

`taskPrompt` используется только для follow-up вопросов или следующего шага с
опциональной дополнительной языковой опорой.

```json
{
  "type": "taskPrompt",
  "id": "warm-up-follow-up-prompt",
  "variant": "followUp",
  "title": "Follow-up questions:",
  "text": "Why did you choose it? Can you give an example?",
  "support": {
    "title": "Possible language:",
    "text": "I chose… because…\n\n**For example:** …"
  }
}
```

Поля:

- `type` — строго `taskPrompt`.
- `id` — обязательный стабильный идентификатор в lowercase kebab-case, уникальный
  среди `taskPrompt` в пределах урока.
- `variant` — строго `followUp`.
- `title` — обязательная непустая строка с заголовком.
- `text` — обязательная непустая строка с основной инструкцией.
- `support` — опциональный объект. Если он присутствует, его `title` и `text`
  обязательны и не могут быть пустыми.

`text` и `support.text` поддерживают тот же Markdown subset, что `teacherNote`:
жирное и курсивное выделение, маркированные и нумерованные списки и разделённые
пустой строкой абзацы. `title` и `support.title` являются обычным текстом без Markdown.

В редакторе администратор может изменять оба заголовка и оба текста, а также
добавлять или удалять `support`. При добавлении интерфейс создаёт пустую
дополнительную секцию и не подставляет предметный заголовок: например,
`Possible language:` должен приходить из JSON конкретного урока. Поля `type`,
`id` и `variant` неизменяемы.
Разделитель показывается автоматически перед существующим `support`.

Не передавайте в JSON цвет, иконку, рамку или разделитель. Не включайте тему
конкретного урока в имена полей или технические шаблоны идентификаторов: используйте
роль и положение компонента, например `warm-up-follow-up-prompt`, а не
`summer-speaking-starters`.

## Personalized Questions

`personalizedQuestions` — неинтерактивный список устных вопросов с отдельной
follow-up репликой для каждого пункта.

```json
{
  "type": "personalizedQuestions",
  "id": "target-vocabulary-personalized-questions",
  "title": "Task 4 · Personalised Questions",
  "instruction": "Answer the questions out loud. There are no right or wrong answers!",
  "items": [{
    "id": "favorite-time-outdoors",
    "question": "What’s your favorite way to **spend time outdoors**?",
    "followUp": "Who do you usually spend that time with?"
  }]
}
```

Поля:

- `type` — строго `personalizedQuestions`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` и `instruction` — обязательные непустые строки.
- `items` — от 1 до 12 элементов с уникальными kebab-case `id` и непустыми
  `question`/`followUp`.
- В вопросах разрешён только безопасный inline Markdown: `**жирный**`,
  `*курсив*` и `***жирный курсив***`. HTML, ссылки, изображения, блочные элементы
  и переносы строк не поддерживаются. Follow-up хранится как обычный текст и
  оформляется курсивом самим компонентом.

Администратор review-черновика может менять заголовок и инструкцию, редактировать,
добавлять и удалять пары, а также менять их порядок. Поля `type`, id компонента и
существующие id элементов не редактируются; новые id создаёт интерфейс.

## Describe and Guess

`describeAndGuess` — финальное дополнительное устное упражнение vocabulary. Ученик и
преподаватель по очереди объясняют слова, не называя их; угаданные слова можно
зачеркнуть нажатием.

```json
{
  "type": "describeAndGuess",
  "id": "target-vocabulary-describe-and-guess",
  "title": "Extra Task · Describe and Guess",
  "instruction": "Take turns with your teacher. Describe the word without saying it. Can your partner guess it?",
  "items": [{
    "id": "describe-hang-out",
    "text": "to hang out (with friends)"
  }],
  "howToPlay": {
    "title": "How to Play",
    "steps": [
      "Choose a word from the list.",
      "Describe it without saying the word or any part of it.",
      "Your partner guesses the word."
    ],
    "tip": "You can use examples, actions, feelings and details, but don’t say the word!"
  }
}
```

Поля:

- `type` — строго `describeAndGuess`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` и `instruction` — обязательные непустые строки без HTML и Markdown.
- `items` — от 1 до 12 слов или фраз с уникальными kebab-case `id` и непустым
  обычным текстом в `text`.
- `howToPlay` — обязательный редактируемый объект. Он содержит непустые `title` и
  `tip`, а также от 1 до 8 непустых строк в `steps`. Генератор использует одинаковый
  стартовый текст правил для всех тем урока.

Нажатие на слово локально включает или снимает зачёркивание. Это состояние не
хранится в JSON и сбрасывается после повторной отрисовки. Кнопка `Показать`
резервируется для отдельной будущей механики student screen и пока не изменяет
состояние компонента.

В review-редакторе администратор может менять заголовок, инструкцию, слова, заголовок
правил, шаги и tip, а также добавлять, удалять и переставлять слова и шаги. Поля
`type`, id компонента и существующие id слов неизменяемы; новые id создаёт интерфейс.

Редактор шаблонов рисует пример компонента с опцией `editGenerated: false`: слова ИИ
подбирает для каждого урока, поэтому в форме вместо них стоит подпись, а в `onSave`
приходят только `title`, `instruction` и `howToPlay`. Когда форма открылась, компонент
вызывает `onEditingChange(true)`, а после отмены или сохранения — `onEditingChange(false)`.

## How to Play

`howToPlay` — самостоятельная зелёная карточка с правилами активности: иконка
геймпада, заголовок, пронумерованные шаги и опциональный Tip. Визуально она
совпадает с guide-блоком внутри `describeAndGuess` и используется для вступления
к свободной устной практике, например к стадии Guided Speaking.

```json
{
  "type": "howToPlay",
  "id": "guided-speaking-how-to-play",
  "title": "How to Play",
  "steps": [
    "Read your role. Keep your card secret.",
    "Talk to your partner. Listen, answer and complete your secret mission.",
    "Decide together. Complete the Shared Outcome."
  ],
  "tip": "Use examples, actions and feelings."
}
```

Поля:

- `type` — строго `howToPlay`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` — обязательный непустой заголовок без HTML и Markdown.
- `steps` — от 1 до 8 непустых строк без HTML и Markdown в порядке отображения.
- `tip` — опциональная непустая строка без HTML и Markdown. Пустое значение не
  передавайте: поле должно отсутствовать целиком. Если tip есть, интерфейс сам
  добавляет подпись `Tip:` и иконку лампочки.

Карточка не хранит состояние и не интерактивна; декоративные картинки (геймпад и
облачка диалога) интерфейс подставляет сам. В review-редакторе администратор может
менять заголовок, шаги и tip, а также добавлять, удалять и переставлять шаги.
Поля `type` и id после генерации неизменяемы.

## Guided Role Cards

`guidedRoleCards` — пара секретных ролевых карточек для Guided Communication.
Каждая карточка впервые показывается тыльной стороной и открывается по нажатию или
клавишам Enter/Space. Teacher view получает обе роли; student view получает только
`student`, причём данные роли `teacher` не создаются в DOM.

```json
{
  "type": "guidedRoleCards",
  "id": "guided-speaking-role-cards",
  "roles": {
    "student": {
      "title": "Student",
      "sections": {
        "want": "- Go swimming\n- Have a picnic",
        "avoid": "- Long walks",
        "secret": "- You have £15.\n- Swimming costs £8.",
        "mission": "- Ask 1 question.\n- Say 1 idea.",
        "goal": "- Choose the final plan together."
      }
    },
    "teacher": {
      "title": "Teacher",
      "sections": {
        "want": "- Go for a bike ride\n- Spend time outside",
        "avoid": "- Go shopping",
        "secret": "- Be home by 5:00 p.m.\n- Bike rental closes at 3:00 p.m.",
        "mission": "- Suggest another idea.\n- Ask: Do you agree?",
        "goal": "- Choose the final plan together."
      }
    }
  }
}
```

Поля `type`, `id`, ключи ролей и набор разделов неизменяемы. Для каждой роли
обязательны непустой обычный `title` и ровно пять Markdown-полей в `sections`:
`want`, `avoid`, `secret`, `mission`, `goal`. Интерфейс самостоятельно подставляет
фиксированные подписи разделов, цвет роли и прозрачные ImageGen-иконки.

В review-редакторе можно менять названия ролей и содержимое всех десяти разделов.
Доступны жирный и курсивный текст, маркированные и нумерованные списки, а также
отмена и сохранение с dirty-state. Открытое/закрытое состояние локальное и в JSON
не сохраняется.

## Speaking Support

`speakingSupport` — общая языковая опора после секретных ролевых карточек. Компонент
содержит общий заголовок и ровно шесть секций, которые интерфейс показывает в
фиксированном порядке сеткой 2×3. На узком экране секции складываются в одну колонку.

```json
{
  "type": "speakingSupport",
  "id": "guided-speaking-support",
  "title": "Speaking Support",
  "sections": {
    "reacting": { "title": "Reacting", "text": "- Really?\n- That sounds fun.\n- I see." },
    "followUpQuestions": { "title": "Follow-up questions", "text": "- Why?\n- What about swimming?" },
    "clarification": { "title": "Clarification", "text": "- What do you mean?\n- Could you explain?" },
    "suggestions": { "title": "Suggestions", "text": "- How about...?\n- We could..." },
    "agreeingDisagreeing": { "title": "Agreeing / Disagreeing", "text": "- I agree.\n- I see your point, but..." },
    "decision": { "title": "Decision", "text": "- So, we agree on...\n- Let’s choose..." }
  }
}
```

Поля `type`, `id`, ключи, количество и порядок секций неизменяемы. Общий `title`,
а также `title` и `text` каждой секции обязательны и не могут быть пустыми. Тексты
секций используют общий Markdown subset: жирный, курсив, маркированные и
нумерованные списки. В review-редакторе администратор может менять общий заголовок,
все шесть заголовков секций и их содержимое, но не может добавлять, удалять или
переставлять секции. Цвета, иконку и адаптивную раскладку интерфейс добавляет сам.

## 3–2–1

`threeTwoOne` — устная рефлексия в конце урока. Три карточки всегда идут в порядке
3 → 2 → 1; цифры и цвета кружков рисует интерфейс.

```json
{
  "type": "threeTwoOne",
  "id": "wrap-up-three-two-one",
  "steps": {
    "three": {
      "prompt": "Name three words or phrases you remember from the lesson."
    },
    "two": {
      "prompt": "Create two sentences with the target grammar.",
      "text": "1. Say something you *used to* think about high-school exchange programs.\n2. Say something a student may need to *get used to* during an exchange."
    },
    "one": {
      "label": "Can-do question",
      "prompt": "Would you recommend doing a high-school exchange? Give one expectation, one real difficulty, and one thing students can get used to."
    }
  }
}
```

Поля:

- `type` — строго `threeTwoOne`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `steps` — объект ровно с ключами `three`, `two` и `one` в этом составе.
- `prompt` — обязательный непустой текст шага с тем же Markdown subset, что `teacherNote`.
- `text` — опциональный непустой Markdown с деталями или примерами. Пустое значение
  не передавайте: поле должно отсутствовать целиком.
- `label` — опциональная непустая однострочная подпись без HTML и Markdown, например
  `Can-do question`. Пустое значение не передавайте.

Карточки не содержат полей ввода: ученик отвечает устно. Цвета кружков, номера и
раскладку интерфейс добавляет сам. В review-редакторе администратор может менять
`prompt`, `text` и `label`, но не может добавлять, удалять или переставлять шаги.
Поля `type`, `id` и набор ключей `steps` после генерации неизменяемы.

## Self-assessment

`selfAssessment` — шкала «как прошло занятие» из трёх фиксированных вариантов.
Варианты, эмодзи и выбор не хранятся в JSON: выбор локальный и сбрасывается после
повторной отрисовки.

```json
{
  "type": "selfAssessment",
  "id": "wrap-up-self-assessment",
  "title": "Self-assessment: How do you feel about today’s lesson?"
}
```

Поля:

- `type` — строго `selfAssessment`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` — обязательная непустая однострочная строка без HTML. Интерфейс сам
  рисует иконку человека и три варианта: `I can do it independently.`,
  `I can do it with some help.`, `I need more practice.`

Не передавайте варианты, цвета, выбранный ответ или `studentVisibility`. В
review-редакторе администратор может менять только заголовок. Поля `type` и `id`
неизменяемы.

Для стадии Wrap-Up типичный порядок такой: `teacherNote`, `threeTwoOne`,
`selfAssessment`, затем `markdownCard` с `Possible language:`.

## Homework Writing

`homeworkWriting` — письменная домашка: ученик пишет текст заданного объёма и
сдаёт его, учитель ставит от 1 до 5 звёзд с комментарием или возвращает текст на
доработку. Иллюстрация общая для всех уроков (`/assets/images/homework-writing.webp`),
в JSON её нет.

```json
{
  "type": "homeworkWriting",
  "id": "homework-comment",
  "title": "Post Your Comment",
  "instruction": "Write your text, then hand it in. Your teacher will check it.",
  "task": "Write a comment of 50–70 words for your class group chat: *Should our school ban phones?*",
  "minWords": 50,
  "maxWords": 70
}
```

Поля:

- `type` — строго `homeworkWriting`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title`, `instruction` — обязательные непустые однострочные строки без HTML.
- `task` — обязательный Markdown задания; в шаблоне может содержать `{{поле}}` для ИИ.
- `minWords`, `maxWords` — целые от 10 до 400, `minWords` не больше `maxWords`.
  Ученик сдаёт текст, когда набрал `minWords` слов; больше `maxWords` можно, счётчик
  тогда жёлтый.

Работа ученика живёт в состоянии занятия (`state.writings[id]`: `text`, `status`
`draft | submitted | returned | checked`, `submittedAt`, `review`), не в уроке.
Действия: ученик — `write-homework` (автосохранение), `submit-homework`,
`reopen-homework` (забрать сданный, пока не проверен); учитель — `review-homework`
(`score` 1–5, `comment`) и `return-homework` (`comment`). Правила переходов общие
для сервера и предпросмотра на клиенте (`applyWritingAction`); сброс этапа стирает
работу. В review-редакторе
администратор меняет заголовок, инструкцию, задание и объём; `type` и `id`
неизменяемы.

## Text Panel

`textPanel` показывает простой текстовый блок с настраиваемыми цветами фона и
акцента. Панель может отображаться с рамкой или без визуального контейнера. Этот
тип не содержит изображений.

```json
{
  "type": "textPanel",
  "id": "lead-in-discussion-questions",
  "text": "1. What does “touch grass” mean?\n2. Do you agree that real-world graphics are boring?\n3. How many days can you survive without your PC or console?",
  "backgroundColor": "#FFFFFF",
  "accentColor": "#6545F5",
  "showBorder": false
}
```

Поля:

- `type` — строго `textPanel`.
- `id` — обязательный уникальный идентификатор в lowercase kebab-case.
- `text` — обязательная непустая строка с общим Markdown subset, включая
  маркированные и нумерованные списки.
- `backgroundColor` — обязательный цвет в формате `#RRGGBB`. Интерфейс автоматически
  выбирает контрастный тёмный или белый цвет текста.
- `accentColor` — опциональный цвет выделения в формате `#RRGGBB`. Он применяется
  к рамке, жирным фрагментам и маркерам списков. По умолчанию совпадает с
  автоматически выбранным цветом текста.
- `showBorder` — опциональный boolean. По умолчанию `true`. Значение `false`
  убирает рамку, тень, скругление и внутренние отступы панели.

Администратор может редактировать `text`, `backgroundColor`, `accentColor` и
`showBorder`. Поля
`leadingPicture` и `trailingPicture` для этого типа запрещены.

## Illustrated Text Panel

`illustratedTextPanel` показывает текстовую панель с настраиваемым цветом фона и
независимыми декоративными изображениями слева и справа.

```json
{
  "type": "illustratedTextPanel",
  "id": "lead-in-gamer-message",
  "text": "**@GamerAlex:** Guys, my parents took my PC away for two weeks!",
  "backgroundColor": "#252A38",
  "leadingPicture": {
    "imagePrompt": "Circular friendly gamer profile avatar, no text, transparent background."
  },
  "trailingPicture": {
    "imagePrompt": "Minimal gaming chat symbol, no text, transparent background."
  }
}
```

Поля:

- `type` — строго `illustratedTextPanel`.
- `id` — обязательный уникальный идентификатор в lowercase kebab-case.
- `text` — обязательная непустая строка с тем же Markdown subset, что `teacherNote`.
- `backgroundColor` — обязательный цвет в формате `#RRGGBB`. Интерфейс автоматически
  выбирает контрастный тёмный или белый цвет текста.
- `leadingPicture` и `trailingPicture` — независимые опциональные объекты. Можно не
  передавать ни один, один или оба объекта.
- `imagePrompt` — обязательный непустой английский промт для каждого присутствующего
  изображения. Изображение должно быть без текста и с прозрачным фоном, когда это
  уместно для иллюстрации.
- `imageSrc` — опциональный служебный URL загруженного изображения. Нейросеть это поле
  не создаёт: его добавляет сервер после загрузки администратором.
- `imageSize` — опциональный размер, в котором картинку рисует Draw Things: `512` (по
  умолчанию) или `1024`. Задаётся в шаблоне, нейросеть его не пишет. Если один промт стоит
  в нескольких местах урока, картинка рисуется один раз в самом большом из их размеров.
- `layout` — опционально, `"scene"` или `"poster"`. Без поля картинки — небольшие
  иконки по бокам текста.
- `label` — опциональная короткая метка над текстом, только при `layout: "scene"` или `"poster"`.
  Пустая строка равна отсутствию метки.

Раскладка `"scene"` показывает сцену: крупную квадратную картинку `leadingPicture`
(до 340 px, чтобы сгенерированные 512 px оставались чёткими) слева, крупный текст
справа. В узкой панели картинка встаёт над текстом на всю ширину. `trailingPicture` в
этой раскладке запрещён. `label` показывается над текстом как метка с иконкой-булавкой;
в режиме редактирования это отдельное поле, и пустое значение убирает метку.

Раскладка `"poster"` — та же сцена, но картинка крупнее и стоит над текстом: картинка и
текст идут одной колонкой по центру шириной до 720 px, поэтому картинку постера рисуют
с `imageSize: 1024`. Для картинки, которую ученик рассматривает и описывает, например
главной картинки урока шаблона 5. Всё остальное
(метка, одна `leadingPicture`, запрет `trailingPicture`) — как у `"scene"`.

```json
{
  "type": "illustratedTextPanel",
  "id": "warm-up-situation",
  "layout": "scene",
  "label": "The Situation",
  "text": "You are in a small café in London. The waiter is coming to your table…",
  "backgroundColor": "#252A38",
  "leadingPicture": {
    "imagePrompt": "A cosy small café with a smiling waiter, modern educational illustration, no text."
  }
}
```

Администратор может редактировать `text`, `backgroundColor` и (в сцене и постере) `label`, а также загружать,
заменять и удалять файл в уже объявленных слотах. Плейсхолдер незагруженного слота и
инструменты управления изображением показываются только после входа в режим
редактирования; обычный preview отображает только готовый текст и уже загруженные
изображения. Не создавайте пустые picture-объекты: если изображение не нужно,
соответствующее поле должно отсутствовать целиком.

Редактор шаблонов рисует панель с опцией `editImagePrompts: true`. Тогда в режиме
редактирования на месте каждой картинки стоит поле её промта (в нём могут быть
`{{поля}}` для ИИ) с кнопкой «Убрать», а на месте отсутствующей — кнопка
«+ Картинка». Загрузки файлов в этом режиме нет: в шаблоне хранятся только промты.

## Text Reading

`textReading` показывает материал для чтения: заголовок, необязательный серый
подзаголовок, основной текст и до двух независимых иллюстраций.

```json
{
  "type": "textReading",
  "id": "reading-text",
  "title": "My Exchange Week Surprise",
  "subtitle": "by ClaryNomad16 · Posted Aug 20",
  "headerImage": {
    "imagePrompt": "Small friendly circular avatar of a teenage student, no text."
  },
  "text": "Last month, I joined a one-week school exchange in Bristol.\n\n...",
  "textImage": {
    "imagePrompt": "Wide educational illustration of a teenage exchange student in a school hallway, no readable text."
  }
}
```

Поля:

- `type` — строго `textReading`.
- `id` — обязательный уникальный идентификатор в lowercase kebab-case.
- `title` — обязательный однострочный заголовок без Markdown.
- `subtitle` — необязательная однострочная строка. Её можно добавить, изменить или
  удалить в редакторе; пустое значение удаляет поле из JSON.
- `text` — обязательная непустая строка с тем же безопасным Markdown subset, что и
  `teacherNote`. Текст хранится одной строкой, а абзацы разделяются пустой строкой.
- `headerImage` и `textImage` — независимые опциональные объекты. Первый слот
  отображается компактно рядом с заголовком, второй — справа от текста и под ним на
  мобильном экране.
- `imagePrompt` — обязательный непустой английский промт. Он создаётся генератором и
  не редактируется в интерфейсе.
- `imageSrc` — опциональный служебный URL загружанного изображения, который добавляет
  сервер. Администратор может загружать, заменять и удалять изображение только в уже
  объявленном слоте.

Незагруженные image-слоты и их промты видны только в режиме редактирования. В обычном
preview отображаются только загруженные файлы. Не создавайте пустые объекты
`headerImage` или `textImage`, если соответствующая иллюстрация не нужна.

После текста для чтения обычно идут один или несколько `multipleChoice` и
отдельный `markdownCard` Answer Key. Сам `textReading` ответов не содержит.

## Audio Player

`audioPlayer` показывает заголовок и один аудиослот. Нейросеть создаёт текст
для озвучки; администратор копирует его во внешний редактор и загружает готовый
файл на место текста — так же, как `imagePrompt` заменяется на `imageSrc`.

```json
{
  "type": "audioPlayer",
  "id": "listening-audio",
  "title": "Listen to the audio",
  "script": "Alex: Hey, Mia! Are you here for AFK Summer too?\nMia: Yes! I got bored at home, so I decided to go offline this summer."
}
```

Поля:

- `type` — строго `audioPlayer`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` — обязательная непустая однострочная строка без HTML и Markdown.
- `script` — обязательный непустой обычный текст для озвучки. Реплики
  разделяются переводом строки. HTML и Markdown запрещены.
- `audioSrc` — опциональный служебный URL загруженного файла. Нейросеть это
  поле не создаёт: его добавляет сервер после загрузки администратором.

Администратор может редактировать `title` и `script`, а также загружать, заменять
или удалять файл в уже объявленном слоте. `type` и `id` после генерации
неизменяемы. Полный текст транскрипции показывается независимо от наличия
аудиофайла; загрузка, замена и удаление файла доступны только в режиме
редактирования. Кнопка копирования находится снизу слева, файловые действия —
снизу справа. Кнопка `Показать` с eye-иконкой закреплена в правом верхнем углу
транскрипции; пока это визуальная заглушка без действия, зарезервированная для
будущего показа транскрипции ученику.

После первого аудиоплеера в listening обычно идут gist-квиз `checkboxChoice`,
повтор того же аудио (`Listen to the audio one more time`), detail-квиз
`multipleChoice` и отдельный `markdownCard` Answer Key. Сам `audioPlayer` ответов
не содержит. Повтор — отдельный компонент с тем же `script` и своим `id`.

## Message Thread

`messageThread` — переписка двух–четырёх человек, как в мессенджере. Любое
сообщение может быть голосовым: тогда вместо `text` в нём вложенный `audioPlayer`
со своим `script`, загружаемым файлом и показом транскрипции ученику.

```json
{
  "type": "messageThread",
  "id": "trip-chat",
  "title": "Read the chat.",
  "people": ["Alex", "Sam"],
  "messages": [
    { "speaker": 0, "day": "Fri, 3 May", "time": "18:40", "text": "Are we still going to the lake?" },
    { "speaker": 1, "day": "Fri, 3 May", "time": "18:42", "text": "Yes! Where shall we meet?" },
    { "speaker": 0, "day": "Sat, 4 May", "time": "08:31",
      "audio": { "type": "audioPlayer", "id": "trip-chat-voice-3", "title": "Voice message", "script": "I’m on the bus, I’ll be ten minutes late." } }
  ]
}
```

Поля:

- `people` — 2–4 различных имени до 60 символов; первый участник — «своя» сторона
  чата, его сообщения справа. У каждого участника есть хотя бы одно сообщение.
- `messages` — 3–12 сообщений по порядку; `speaker` — индекс в `people`.
- `day` — подпись дня до 40 символов («Fri, 3 May»), `time` — `ЧЧ:ММ`. Каждая
  отметка есть либо у всех сообщений, либо ни у одного. Подпись дня выводится
  разделителем там, где день меняется.
- `text` — текст до 1000 символов без HTML; у голосового вместо него `audio` с id
  `<id переписки>-voice-<номер сообщения>`.

Ученик видит голосовое по правилам `audioPlayer`: плеер, когда файл загружен, и
транскрипцию, когда её показал преподаватель. Пока файла нет, в пузыре подпись
«Voice message». В черновике кнопка «Редактировать» меняет заголовок, имена, дни,
время и тексты; авторы сообщений, их порядок и голосовые остаются, а текст
голосового правится в его плеере.

## Embedded Activity

`embeddedActivity` встраивает в урок упражнение с другого сайта, например
Wordwall: заголовок, короткая инструкция и страница сайта во фрейме. Нейросеть
этот компонент не создаёт: блок ставится статичным в шаблоне, ссылку вставляет
администратор в шаблоне или в уроке.

```json
{
  "type": "embeddedActivity",
  "id": "practice-wordwall",
  "title": "Play the game",
  "instruction": "Match the words with the pictures.",
  "src": "https://wordwall.net/embed/0123456789abcdef",
  "aspectRatio": 1.316
}
```

Поля:

- `type` — строго `embeddedActivity`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` — обязательная непустая однострочная строка.
- `instruction` — опциональная однострочная инструкция.
- `src` — опциональный https-адрес страницы. Без него блок показывает
  заглушку «Упражнение пока не добавлено».
- `aspectRatio` — опциональное отношение ширины фрейма к высоте от 0.25 до 4,
  по умолчанию 4:3.

В редакторе (✎) администратор вставляет ссылку или целиком код `<iframe>`:
из кода берутся адрес и пропорции по `width` и `height`. Подходит любой
https-адрес. Фрейм изолирован `sandbox`: скрипты сайта работают, но
перейти со страницы урока они не могут. В классе ученик видит тот же фрейм, а
состояние упражнения внутри него не синхронизируется.

## This or That

`thisOrThat` показывает от одной до восьми независимых пар. В каждой паре ученик
выбирает один из двух вариантов.

```json
{
  "type": "thisOrThat",
  "id": "warm-up-this-or-that",
  "items": [{
    "id": "summer-choice-one",
    "options": [{
      "id": "minecraft-house",
      "caption": "Building a house in Minecraft",
      "imagePrompt": "Colorful square cartoon illustration of a child building a wooden house in a block-based video game, no text."
    }, {
      "id": "beach-sandcastle",
      "caption": "Building a sandcastle on the beach",
      "imagePrompt": "Colorful square cartoon illustration of a sandcastle on a sunny beach, no text."
    }]
  }]
}
```

Поля:

- `type` — строго `thisOrThat`.
- `id` — обязательный уникальный идентификатор компонента в lowercase kebab-case.
- `items` — массив из 1–8 пар; у каждой пары обязательный уникальный `id` и ровно два `options`.
- `caption` — обязательная непустая подпись, отображаемая под вариантом.
- `imagePrompt` — обязательный непустой промт на английском для квадратной иллюстрации без текста. Пока изображения нет, интерфейс показывает помещающуюся часть промта и кнопку копирования полного текста.
- `imageSrc` — опциональный служебный URL загруженного изображения. Нейросеть это поле не создаёт: его добавляет сервер после загрузки администратором.

Все идентификаторы внутри компонента уникальны и записываются в lowercase kebab-case.
Не передавайте состояние выбора в JSON содержания урока. В черновике и библиотеке
оно локальное и независимо для каждой пары. В живом классе Warm Up выбор ученика
сохраняется отдельно от содержания и синхронизируется с наблюдающим преподавателем. В редакторе можно только загрузить, заменить или
удалить изображение; `caption` и `imagePrompt` остаются неизменными. После удаления
изображения снова показывается сохранённый промт.

## Dropdown Choice

`dropdownChoice` показывает связный текст с интерактивными выпадающими списками.
Компонент подходит для контекстных заданий, в которых ученик выбирает правильное
слово или фразу для каждого пропуска.

Перед каждым dropdown компонент автоматически показывает его номер в порядке
появления в тексте: `(1)`, `(2)` и так далее. Номер является только визуальной
подписью: он не входит в `text`, варианты `options` или `answer`.

```json
{
  "type": "dropdownChoice",
  "id": "target-vocabulary-context-dropdown",
  "title": "**Task 2 · Vocabulary in Context — Dropdown**",
  "instruction": "Fill in the blanks with the correct words from the dropdown lists.",
  "text": "This summer, I wanted [[hang-out-context]] and spend less time at home.",
  "accentColor": "#6545F5",
  "choices": [{
    "id": "hang-out-context",
    "options": ["to get bored", "to hang out (with friends)", "to stay up late"],
    "answer": "to hang out (with friends)"
  }]
}
```

Поля:

- `type` — строго `dropdownChoice`.
- `id` — обязательный уникальный идентификатор компонента в lowercase kebab-case.
- `title` — обязательная непустая строка. Разрешён только `**жирный текст**`;
  выделенный фрагмент окрашивается в `accentColor`.
- `instruction` — обязательная непустая строка без HTML и Markdown.
- `text` — непустой текст с 1–12 маркерами вида `[[choice-id]]`. В обычном тексте
  разрешён только `**жирный текст**`, который окрашивается в `accentColor`.
  Маркеры выделения не могут пересекать dropdown-пропуск или перевод строки.
  Одиночные переводы строки сохраняются, пустая строка создаёт новый абзац.
- `accentColor` — опциональный цвет выделенного жирного текста в формате `#RRGGBB`.
  По умолчанию используется почти чёрный `#17182D`.
- `choices` — от 1 до 12 объектов с уникальными lowercase kebab-case `id`, от 2 до
  12 уникальных `options` и `answer`, который в точности совпадает с вариантом.
- Каждый id из `choices` должен встретиться в `text` ровно один раз, лишние или
  повторные маркеры запрещены. Одинаковый текст ответа разрешён в разных choices.
- HTML и любой Markdown кроме описанного `**жирного текста**` в `title` и `text`
  запрещены. В `instruction`, `options` и `answer` Markdown запрещён полностью.
  Старое поле `segments` не поддерживается.

После выбора неверный вариант подсвечивается красным и остаётся доступным для
повторной попытки. Верный вариант подсвечивается зелёным и блокируется. Состояние
ответов локальное: оно не передаётся в JSON и сбрасывается после повторной отрисовки.
В review-редакторе администратор меняет заголовок, инструкцию и текст прямо в
карточке. Выделенный фрагмент можно превратить в dropdown; для каждого пропуска
можно менять правильный ответ, добавлять и удалять варианты или убрать пропуск.
В режиме редактирования жирное выделение показывается исходными маркерами `**`,
чтобы они сохранялись без потерь. Поля `type`, `id`, `accentColor` компонента и id
существующих choices неизменны.

## Gap Fill

`gapFill` показывает связный текст с текстовыми пропусками. Ученик вводит форму
слова или фразы. Компонент подходит для диалогов и Complete the gaps, когда нужна
не готовая опция, а самостоятельный ввод. В пустом поле можно показать пример —
например первую форму глагола, — а под полем постоянную подсказку, например перевод.

```json
{
  "type": "gapFill",
  "id": "grammar-focus-complete-the-gaps",
  "title": "**Task 2. Complete the gaps with the correct form of the verbs.**",
  "instruction": "Read the dialogue and type the correct form of the verbs.",
  "text": "**Mia:** Hi, Leo! What [[mia-do]] after school before camp?\n**Leo:** I [[leo-play]] co-op games every evening.",
  "accentColor": "#6545F5",
  "gaps": [{
    "id": "mia-do",
    "example": "do",
    "answer": "did you use to do"
  }, {
    "id": "leo-play",
    "example": "play",
    "answer": "used to play"
  }]
}
```

Поля:

- `type` — строго `gapFill`.
- `studentVisibility` — необязательное `always` (поведение по умолчанию) или `controlled`. Во втором случае преподаватель открывает задание кнопкой «Показать»; скрытие сохраняет ответы, сброс стадии очищает ответы и видимость.
- `fieldSize` — необязательное `wide`: для ответов целым предложением. Поле стоит под предложением на всю ширину задания. Без флага поля стандартной ширины стоят внутри строки.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` — обязательная непустая строка. Разрешён только `**жирный текст**`;
  выделенный фрагмент окрашивается в `accentColor`.
- `instruction` — обязательная непустая строка без HTML и Markdown.
- `text` — непустой текст с 1–12 маркерами вида `[[gap-id]]`. В обычном тексте
  разрешён только `**жирный текст**`, который окрашивается в `accentColor`.
  Маркеры выделения не могут пересекать пропуск или перевод строки.
  Каждая строка показывается отдельным рядом, пустые строки пропускаются.
- `accentColor` — опциональный цвет выделенного жирного текста в формате
  `#RRGGBB`. По умолчанию используется почти чёрный `#17182D`. Placeholder
  в поле тусклый; от `accentColor` берётся только лёгкий оттенок.
- `gaps` — от 1 до 12 объектов с уникальными lowercase kebab-case `id` и
  обязательным `answer`. Опциональный `example` — короткий plain text,
  который показывается внутри пустого поля. Пустой example не передавайте.
  `example` может совпадать с `answer`. Опциональный `hint` — короткий plain
  text под полем, который остаётся виден во время ввода.
- Каждый id из `gaps` должен встретиться в `text` ровно один раз, лишние или
  повторные маркеры запрещены. Одинаковый текст ответа или примера разрешён
  в разных пропусках.
- HTML и любой Markdown кроме описанного `**жирного текста**` в `title` и `text`
  запрещены. В `instruction`, `answer`, `example` и `hint` Markdown запрещён полностью.

Во время ввода совпадение проверяется без учёта регистра, крайних и повторяющихся
пробелов, а также прямого и типографского апострофа. Верный ответ получает
зелёную галочку; неверный ответ никак не помечается, и поле остаётся доступным
для исправления. Ответы ученика не сохраняются в JSON.

Answer Key в этот компонент не встроен. Если ключ нужен, добавьте отдельный
`markdownCard` с `studentVisibility: "teacherOnly"`. Для двух колонок
нумерованных ответов используйте `layout: "columns"` и формат `**1.**`, потому
что markdown-список всегда начинается с единицы.

В review-редакторе администратор меняет заголовок, инструкцию и текст прямо в
карточке. Выделенный фрагмент можно превратить в пропуск: он становится
стартовым `example` и черновиком `answer`. Для каждого пропуска можно менять
ответ, пример и подсказку или убрать пропуск. В режиме редактирования жирное выделение
показывается исходными маркерами `**`. Поля `type`, `id`, `accentColor`
компонента и id существующих gaps неизменны.

## Mini Situation

`miniSituation` — свободная письменная практика. Ученик читает мини-ситуацию и
пишет несколько предложений своими словами. Ответы не проверяются и не
сохраняются в JSON; преподаватель смотрит их на занятии.

```json
{
  "type": "miniSituation",
  "id": "grammar-focus-mini-situation",
  "title": "Task 3. Free Practice — Mini Situation",
  "instruction": "Read the situation and write 3–5 sentences. Your answer will be checked by the teacher.",
  "sentenceCount": 5,
  "situation": {
    "type": "illustratedTextPanel",
    "id": "grammar-focus-mini-situation-prompt",
    "text": "You are helping to prepare the AFK Summer camp stream. Describe what people are doing now, what they usually do at the camp, and what is different today. Explain what you still need for the stream.",
    "backgroundColor": "#F4F0FF",
    "leadingPicture": {
      "imagePrompt": "Simple purple line-art camping tent with a small flag, no text, transparent background."
    }
  }
}
```

Поля:

- `type` — строго `miniSituation`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` и `instruction` — обязательные непустые строки без HTML и Markdown.
- `sentenceCount` — целое число от 3 до 8. Это число пустых полей для предложений,
  а не правильный ответ.
- `situation` — вложенный `illustratedTextPanel` со своим уникальным kebab-case
  `id`. Для этого компонента обязателен `leadingPicture` с непустым английским
  `imagePrompt`. `trailingPicture` не передавайте, если правая картинка не нужна.
  Текст ситуации использует тот же Markdown subset, что `teacherNote`.
  `backgroundColor` — обязательный `#RRGGBB`.

Бейдж `Manual check` интерфейс добавляет сам. Не передавайте цвет заголовка,
иконку проверки или тексты ученика.

В review-редакторе администратор меняет заголовок и инструкцию на месте, а также
добавляет и удаляет слоты в пределах 3–8. Текст ситуации, цвет фона и картинка
редактируются карандашом вложенной панели так же, как обычный
`illustratedTextPanel`; промт незагруженного слота виден только в режиме
редактирования панели. Поля `type` и оба id после генерации неизменяемы.

## Card Row

`cardRow` — ряд из двух-трёх нейтральных карточек `markdownCard`, стоящих рядом.
Используется для опор и дифференциации свободной практики: например
Writing Support, Support и Challenge рядом с miniSituation. На узком экране
карточки переносятся сеткой сами: 3 → 2+1 → одна колонка.

```json
{
  "type": "cardRow",
  "id": "grammar-focus-practice-support-row",
  "items": [{
    "type": "markdownCard",
    "id": "grammar-focus-writing-support",
    "title": "Writing Support",
    "icon": "pencil",
    "accentColor": "#20A85B",
    "studentVisibility": "always",
    "text": "1. Right now, ...\n2. Usually, ..."
  }, {
    "type": "markdownCard",
    "id": "grammar-focus-support",
    "title": "Support",
    "icon": "lifeRing",
    "accentColor": "#20A85B",
    "studentVisibility": "always",
    "text": "- **Word bank:** stream, camp area, map\n- **Model sentence:** “Right now, Leo is building a new bridge.”"
  }, {
    "type": "markdownCard",
    "id": "grammar-focus-challenge",
    "title": "Challenge",
    "icon": "trophy",
    "accentColor": "#6545F5",
    "studentVisibility": "always",
    "text": "- Use a negative sentence.\n- Link ideas with *because*, *but* or *so*."
  }]
}
```

Поля:

- `type` — строго `cardRow`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `items` — от 2 до 3 объектов и только типа `markdownCard` (каждый со всеми
  своими обязательными полями). Вложенный `cardRow` и любые другие типы запрещены.
- id элементов `items` не должны повторяться внутри ряда.

Состав ряда после генерации неизменяем: интерфейс не добавляет и не удаляет
карточки. Каждая карточка ряда остаётся обычной `markdownCard`: администратор
редактирует её карандашом, а сервер находит её по id внутри ряда через общий
обход компонентов. Не кладите в ряд интерактивные задания — только статичные
карточки. Не используйте ряд для простого перечисления: если содержимое — один
блок текста, достаточно одной `markdownCard` с `sections` и `layout: "columns"`.

## Fill in the Blanks

`fillInBlanks` показывает небольшой перемешанный банк слов и нумерованные
предложения с одним текстовым пропуском в каждом. Компонент подходит для
самостоятельного воспроизведения слов и фраз из vocabulary без выпадающих
вариантов.

```json
{
  "type": "fillInBlanks",
  "id": "target-vocabulary-fill-in-blanks",
  "title": "Task 3 · Fill in the Blanks",
  "instruction": "Use the words and phrases in the box to complete the sentences.",
  "items": [{
    "id": "fill-item-chill-out",
    "before": "After a long week, I like to",
    "answer": "chill out",
    "after": "and watch a movie."
  }]
}
```

Поля:

- `type` — строго `fillInBlanks`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор компонента.
- `title` и `instruction` — обязательные непустые строки без HTML и Markdown.
- `items` — от 1 до 12 предложений; их `id` уникальны внутри компонента и записаны
  в lowercase kebab-case.
- `before` и `after` задают текст слева и справа от единственного пропуска. Одно из
  этих полей может быть пустым, но не оба одновременно.
- `answer` — обязательное правильное слово или фраза в нужной для предложения
  грамматической форме. HTML и Markdown во всех строках запрещены.

Перед предложениями компонент автоматически показывает значения `items[].answer`
в перемешанном inline-банке. Банк не является отдельным полем JSON и не
сохраняется; он пересобирается при каждой отрисовке. Это подсказка для ученика,
а Teacher Answer Key ниже строится из тех же ответов и показывается только
преподавателю.

Во время ввода совпадение проверяется без учёта регистра, крайних и повторяющихся
пробелов. Верный ответ получает зелёную галочку; неверный ответ никак не помечается,
и поле остаётся доступным для исправления. Ответы ученика не сохраняются в JSON.

Teacher Answer Key строится непосредственно из `items[].answer` и скрывается в
student view. В review-редакторе администратор может изменять обе части предложения
и правильный ответ, добавлять и удалять строки и менять их порядок. `type`, `id`,
`title` и `instruction` после генерации не редактируются. Нейросеть должна брать
целевые ответы из vocabulary и адаптировать их грамматическую форму к предложению.

## Drag Words in Text

`dragWordsInText` показывает связный текст с пропусками и общий банк слов.
Ученик перетаскивает слово в пропуск или выбирает слово и затем пропуск.
Компонент подходит для Complete the Rule и похожих заданий на восстановление
формулировки.

```json
{
  "type": "dragWordsInText",
  "id": "grammar-presentation-complete-the-rule",
  "title": "Complete the Rule",
  "instruction": "Drag the correct words into the gaps.",
  "words": ["past", "base verb", "comfortable", "-ing", "future", "infinitive with to"],
  "text": "used to + [[base verb]]. We use it for habits or states that were true in the [[past]] but are different now.\n\nget used to + noun / verb + [[-ing]]. It means to become [[comfortable]] with a new situation."
}
```

Поля:

- `type` — строго `dragWordsInText`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор.
- `title` и `instruction` — обязательные непустые строки без HTML и Markdown.
- `words` — от 2 до 12 уникальных непустых строк в порядке банка.
- `text` — обязательный непустой текст с 1–8 пропусками вида `[[answer]]`.
  Каждый `answer` после нормализации пробелов точно совпадает с одним словом
  из `words`. Ответы уникальны: одно слово банка закрывает максимум один пропуск.
- Слова из `words`, которые не встречаются в пропусках, — дистракторы. Их может
  не быть, если пропусков не меньше двух.
- Внутри `[[...]]` нельзя скобки, перевод строки и пустое значение. В тексте
  вокруг пропусков HTML и Markdown запрещены. `[[` / `]]` вне маркеров запрещены.
- Пустая строка внутри `text` разделяет абзацы; одиночный перевод строки остаётся
  переносом. HTML в JSON не передавайте.

Неверный ответ не остаётся в пропуске: чип возвращается в банк. Верный ответ
подсвечивается зелёным и блокируется. Состояние локальное и не хранится в JSON.

Answer Key в этот компонент не встроен. Если ключ нужен, добавьте отдельный
`markdownCard` с `studentVisibility: "teacherOnly"`.

В review-редакторе администратор правит заголовок, инструкцию, банк и текст
прямо в том же каркасе, без отдельной формы сегментов. Выделенное слово
становится пропуском; маркеры `[[...]]` в интерфейсе не показываются. Поля
`type` и `id` неизменны.

## Checkbox Choice

`checkboxChoice` показывает один или несколько вопросов с чекбоксами. В каждом
вопросе может быть несколько верных вариантов. Компонент подходит для listening
gist и других заданий формата «выберите все верные ответы».

```json
{
  "type": "checkboxChoice",
  "id": "listening-gist-quiz",
  "title": "Task 1. Listening for Gist",
  "instruction": "Choose the correct options.",
  "items": [{
    "id": "conversation-place",
    "question": "Where does the conversation take place?",
    "options": [
      "At home",
      "At the AFK Summer camp office",
      "On a school bus"
    ],
    "answers": ["At the AFK Summer camp office"]
  }]
}
```

Поля:

- `type` — строго `checkboxChoice`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор компонента.
- `title` и `instruction` — обязательные непустые строки без HTML и Markdown.
- `items` — от 1 до 12 вопросов; их `id` уникальны внутри компонента и записаны
  в lowercase kebab-case.
- `question` — обязательный непустой текст вопроса без разметки.
- `options` — от 2 до 12 уникальных непустых строк. Буквы A, B, C в ученическом
  интерфейсе не показываются.
- `variant` — необязательный, только `"compact"`: варианты стоят сеткой из
  коротких плиток. Подходит для коротких вариантов, например слов, которые
  ученик слышит в аудио.
- `answers` — обязательный непустой массив уникальных строк. Каждая строка
  в точности совпадает с одним из `options`. Один верный вариант тоже передаётся
  массивом из одного элемента. При сохранении ответы выстраиваются в порядке
  `options`.
- HTML и Markdown во всех видимых строках запрещены. Поля `explanation` нет:
  пояснения живут в отдельном Answer Key.

Один вопрос отображается без нумерации. Несколько вопросов нумеруются. Клик сразу
проверяет вариант. Неверный вариант подсвечивается красным и блокируется. Верный
вариант подсвечивается зелёным, отмечается галочкой и блокируется; остальные
варианты остаются доступными, пока не будут отмечены все `answers`. Для
преподавателя невыбранные верные варианты заранее помечены тускло-зелёным.
Состояние ответов локальное: оно не передаётся в JSON и сбрасывается после
повторной отрисовки.

Учителю верные варианты подсвечены в самом задании, поэтому отдельный ключ
нужен только ради пояснений. Компонент их не хранит: добавьте после квизов
стадии `markdownCard` с `studentVisibility: "teacherOnly"` и пояснениями по
номерам вопросов.

В listening типичный порядок такой: `teacherNote`, `audioPlayer`, gist-квиз
`checkboxChoice`, повтор `audioPlayer`, detail-квиз `multipleChoice`, затем
Answer Key.

В review-редакторе администратор может изменять заголовок, инструкцию, вопросы,
варианты и набор верных ответов, а также добавлять, удалять и менять порядок
вопросов и вариантов. Поля `type`, id компонента и существующие id вопросов
неизменяемы; новые id создаёт интерфейс.

## Multiple Choice

`multipleChoice` показывает один или несколько вопросов с выбором одного верного
варианта. Компонент подходит для reading/listening и других заданий с фиксированным
правильным ответом.

```json
{
  "type": "multipleChoice",
  "id": "reading-gist-quiz",
  "title": "Task 1. Reading for Gist",
  "instruction": "Choose the best answer.",
  "items": [{
    "id": "main-idea",
    "question": "What is the main idea of the text?",
    "options": [
      "The writer had a terrible trip and wants to forget it.",
      "The writer discovered that an exchange week was challenging but rewarding.",
      "The writer mostly wanted to talk about famous places in Bristol."
    ],
    "answer": "The writer discovered that an exchange week was challenging but rewarding.",
    "explanation": "The text is about expectations, challenges, and positive results."
  }]
}
```

Поля:

- `type` — строго `multipleChoice`.
- `id` — обязательный уникальный lowercase kebab-case идентификатор компонента.
- `title` и `instruction` — обязательные непустые строки без HTML и Markdown.
- `items` — от 1 до 12 вопросов; их `id` уникальны внутри компонента и записаны
  в lowercase kebab-case.
- `question` — обязательный непустой текст вопроса без разметки.
- `options` — от 2 до 12 уникальных непустых строк. Буквы A, B, C интерфейс
  проставляет сам по порядку вариантов.
- `answer` — обязательная строка, которая в точности совпадает с одним из `options`.
- `explanation` — опциональная непустая строка без разметки. Пустое значение не
  передавайте: поле должно отсутствовать целиком. Если пояснение есть, после
  верного ответа интерфейс показывает `Correct!` и этот текст.
- HTML и Markdown во всех видимых строках запрещены.

Один вопрос отображается без нумерации. Несколько вопросов нумеруются и
оборачиваются во внутренние карточки. Неверный вариант подсвечивается красным
и остаётся доступным для повторной попытки. Верный вариант подсвечивается
зелёным и блокирует вопрос. Для преподавателя верные варианты заранее
помечены тускло-зелёным. В черновике состояние ответов локальное и не передаётся в JSON урока.
В живом классе Reading ответы сохраняются в состоянии класса и синхронизируются
между учеником и учителем; правила проверки общие с черновиком.

Teacher Answer Key в этот компонент не встроен. Верные варианты учителю и так
подсвечены, поэтому ключ нужен ради пояснений: добавьте после всех квизов
стадии `markdownCard` с `studentVisibility: "teacherOnly"` и пояснениями по
номерам вопросов. Вопрос без `explanation` в ключ не попадает.

В reading типичный порядок такой: `teacherNote`, `textReading`, gist-квиз из
одного вопроса, detail-квиз из нескольких вопросов, затем Answer Key. Listening
оформляется отдельной стадией; её `teacherNote` размещается первым, затем
`audioPlayer`, gist-квиз `checkboxChoice`, повтор `audioPlayer`, detail-квиз
`multipleChoice` и Answer Key. Для нескольких квизов в одном ключе группируйте
пояснения по Task:

```json
{
  "type": "markdownCard",
  "id": "reading-answer-key",
  "title": "Answer Key",
  "text": "**Task 1:**\n\nThe text is about expectations, challenges, and positive results.\n\n**Task 2:**\n\n**1.** The writer was nervous because they had never stayed with a host family before.\n\n**2.** On the first day, the writer got lost in the school building.",
  "icon": "check",
  "accentColor": "#20A85B",
  "studentVisibility": "teacherOnly"
}
```

Абзацы в `text` разделяйте пустой строкой, иначе соседние строки сольются.

В review-редакторе администратор может изменять заголовок, инструкцию, вопросы,
варианты, правильный ответ и пояснение, а также добавлять, удалять и менять
порядок вопросов и вариантов. Поля `type`, id компонента и существующие id
вопросов неизменяемы; новые id создаёт интерфейс.

## Template 2: Odd One Out

`createSyntheticLesson(topic, { template: 'template-2' })` builds a synthetic-only draft with
`teacherNote`, `oddOneOut`, and a teacher-only `markdownCard` in Warm Up. All stages contain
demonstration content. Wrap-Up copies template 1 in full: Teacher Note, 3–2–1,
Self-assessment, and Possible language. The default call still creates template 1.

`oddOneOut` has `id`, `title`, `instruction`, and 1–12 `items`. Each item contains a unique
kebab-case `id`, exactly four distinct plain-text `options`, an `answer` matching one option,
and a required plain-text `explanation`. Synthetic content uses four rows. Word order is fixed.

The editor provides inline word inputs and one mode switch to mark the odd word. The draft
tracks the answer by position, so editing its spelling preserves the selection. Row movement
and deletion live in collapsed row actions. Invalid or failed saves preserve the draft.

`PATCH /api/lesson-drafts/:id/components/oddOneOut/:componentId` accepts `title`, `instruction`, `items`.
It validates ownership and review status, then persists the exercise and its sibling key
(`:componentId-answer-key`) together. Missing or duplicate keys produce 409 without saving.
The derived key cannot be edited separately; its explanations come from the exercise.

Live lessons use `choose-option` and the shared exercise reducer. Wrong choices allow retries;
a correct choice is crossed out and locks that row. Stage reset clears the shared answers.
Teacher notes and the key remain hidden from the student.

## Sentence Correction

`sentenceCorrection` — Task 3 шаблона 2: ученик переписывает предложения с
ошибками. `items` содержит 1–12 объектов `{ id, text, answers }`; `answers` —
1–8 допустимых полных предложений. ID компонента и пунктов — уникальные
lowercase kebab-case значения. `title`, `instruction`, `text` и ответы —
непустой plain text до 1000 символов. `accentColor` — необязательный #RRGGBB.

На широком экране пункты идут сверху вниз в двух колонках (для восьми пунктов
1–4 слева, 5–8 справа), до 700px — одной колонкой. Под исходным предложением
расположено поле полного ответа. Правильный ответ получает зелёную галочку,
остальные остаются без красной подсветки; правильный ответ можно изменить.
Проверка не учитывает регистр, повторяющиеся/крайние пробелы, тип апострофа и
одну финальную точку. Вопросительные знаки значимы. Другие формы, включая
сокращения, принимаются только при наличии в `answers`.

В review-редакторе меняются заголовок, инструкция, исходные предложения и
варианты ответов (каждый с новой строки); число, порядок и ID пунктов
сохраняются. `PATCH /api/lesson-drafts/:id/components/sentenceCorrection/:componentId`
проверяет владельца и статус review, валидирует данные и атомарно сохраняет
задание вместе с ключом. Отдельное редактирование производного ключа запрещено.

`createSentenceCorrectionAnswerKey` создаёт существующий `markdownCard` с ID
`${component.id}-answer-key`, заголовком `Answer key`, двумя колонками и
`studentVisibility: teacherOnly`. Все допустимые варианты берутся из задания.

## Category Sort

`categorySort` — «Разложи по группам»: ученик раскладывает карточки со словами
или фразами по 2–4 корзинкам-группам. Нажимает карточку, затем корзинку, или
перетаскивает карточку на корзинку.

```json
{
  "type": "categorySort",
  "id": "warm-up-category-sort",
  "title": "At the café: who says it?",
  "instruction": "Tap a phrase, then tap the right basket. You can also drag it.",
  "categories": [
    { "id": "customer", "title": "Customer" },
    { "id": "waiter", "title": "Waiter" }
  ],
  "items": [
    { "id": "menu", "text": "Can I have the menu, please?", "categoryId": "customer" },
    { "id": "ready", "text": "Are you ready to order?", "categoryId": "waiter" },
    { "id": "bill", "text": "Could we have the bill, please?", "categoryId": "customer" },
    { "id": "drink", "text": "Anything to drink?", "categoryId": "waiter" }
  ]
}
```

Поля:

- `type` — строго `categorySort`; других полей, кроме перечисленных, нет.
- `id`, `categories[].id`, `items[].id` — lowercase kebab-case; id групп и id
  карточек уникальны.
- `title` и `instruction` — непустой plain text до 1000 символов.
- `categories` — 2–4 группы в порядке показа; `title` до 40 символов, названия
  различны без учёта регистра. Длинное название сжимается до двух строк с
  многоточием, полностью оно видно во всплывающей подсказке.
- `items` — 4–16 карточек; `text` до 80 символов, тексты различны без учёта
  регистра; `categoryId` — id одной из групп. В каждой группе минимум одна карточка.
- HTML и Markdown во всех строках запрещены; пробелы нормализуются.

Проверка идёт сразу, по одной карточке. Верная карточка улетает в корзинку,
счётчик на корзинке растёт, а её текст появляется в списке под корзинкой (слова
идут в порядке, в котором их положили). Неверная возвращается в набор, корзинка
вздрагивает и показывает ×. Нажатие на корзинку без выбранной карточки ничего не
делает. У преподавателя (`viewerRole: 'teacher'`), пока карточка выбрана или её
перетаскивают, приподнимается нужная корзинка — в том числе когда карточку взял
ученик; ученик этой подсказки не видит. Когда разложено всё, появляется «All sorted!», а корзинки и списки
становятся зелёными. Answer Key в
компонент не встроен: ответы — это сами `categoryId`. Блок шаблона
(`categorySort`, см. [lesson-templates.md](lesson-templates.md)) может добавить
ключ отдельной карточкой.

Сообщения `normalizeCategorySort` — по-русски, для преподавателя: их показывают
форма редактирования, ответ сервера и ошибка генерации.

В review-редакторе (`settings.onSave`) рядом с заголовком есть кнопка ✎: задание
сменяется формой, ✓ сохраняет, «Отмена» и Escape возвращают задание. В форме —
заголовок, инструкция и блок на каждую группу: название, карточки (текст, выбор
группы, удаление) и «+ карточка»; ниже «+ группа» (новая группа приходит с пустой
карточкой). Удаление группы убирает и её карточки. Кнопки не дают выйти за 2–4
группы и 4–16 карточек; остальное (пустые и повторяющиеся тексты, группа без
карточек) проверяет `normalizeCategorySort`, ошибка показывается над формой. Id
групп и карточек сохраняются, новые получают свободные `group-N` и `card-N`.
`PATCH /api/lesson-drafts/:id/components/categorySort/:componentId` принимает `title`,
`instruction`, `categories` и `items`, проверяет владельца и статус review и
сохраняет нормализованное задание. На занятии `onSave` не передаётся, и формы нет.

В живом классе порядок карточек в наборе перемешивается один раз на занятие и
хранится в `_layouts` (`{ order }`); порядок корзинок — авторский. Участники
получают `presentation`: `{ type, id, title, instruction, categories, items:
[{ id, text }], answerKey: { [itemId]: categoryId } }`, где `items` идут в порядке
раскладки.

Общее состояние: `{ selectedId, placed, attempt }`. `selectedId` — выбранная
карточка или `null`; `placed` — id верно разложенных карточек в порядке, в котором
их положили (группа восстанавливается по `answerKey`); `attempt` — последняя
попытка `{ id?, sequence, itemId, targetId, correct }`, где `targetId` — id группы.
Неверная попытка `placed` не меняет. Списки под корзинками строятся из `placed`,
поэтому у всех участников они одинаковы.

Действия (ученик и преподаватель):

- `select-word` с `itemId` (или `null`) — выбрать карточку, которая ещё не
  разложена.
- `match-word` с `itemId`, `targetId` и необязательным `attemptId` — положить
  карточку в группу. Карточка должна существовать и ещё не лежать в корзинке,
  группа — существовать. После попытки выбор снимается.

Анимации запускаются по новой попытке, поэтому их видят оба участника; при
открытии уже решённого задания они не проигрываются. Сброс стадии очищает
состояние, раскладка остаётся прежней.

## Line Order

`lineOrder` — «Расставь по порядку»: ученик расставляет перемешанные реплики
диалога или события истории в правильном порядке и нажимает Check. Строку можно
перетащить за ручку ⋮⋮ или двигать кнопками ↑ ↓.

```json
{
  "type": "lineOrder",
  "id": "warm-up-line-order",
  "title": "At the café: put the dialogue in order",
  "instruction": "Drag a line by the handle or use the arrows, then press Check.",
  "look": "dialogue",
  "speakers": [
    { "id": "waiter", "name": "Waiter" },
    { "id": "customer", "name": "Customer" }
  ],
  "lines": [
    { "id": "greet", "text": "Good evening! Are you ready to order?", "speakerId": "waiter" },
    { "id": "order", "text": "Yes, I’d like the chicken soup, please.", "speakerId": "customer" },
    { "id": "drink", "text": "Would you like anything to drink?", "speakerId": "waiter" },
    { "id": "water", "text": "Just a glass of water, please.", "speakerId": "customer" }
  ]
}
```

Поля:

- `type` — строго `lineOrder`; других полей, кроме перечисленных, нет.
- `id`, `speakers[].id`, `lines[].id` — lowercase kebab-case; id собеседников и id
  строк уникальны.
- `title` и `instruction` — непустой plain text до 1000 символов.
- `look` — `dialogue` (реплики-пузыри, как в мессенджере), `story` (карточки
  событий с номером позиции) или `timeline` (те же карточки, номера — точки на
  вертикальной линии слева).
- `speakers` — только для `dialogue`: ровно два собеседника, `name` до 24
  символов, имена различны без учёта регистра. Первый говорит слева, второй справа;
  имя показывается над каждой репликой.
- `lines` — 3–8 строк **в правильном порядке**; `text` до 160 символов, тексты
  различны без учёта регистра. В `dialogue` у каждой строки `speakerId` — id
  одного из собеседников, и у каждого собеседника есть хотя бы одна реплика; в
  `story` и `timeline` поля `speakerId` нет.
- HTML и Markdown во всех строках запрещены; пробелы нормализуются.

Check закрепляет строки, стоящие на своих местах: они зеленеют, вместо ручки
появляется ✓, кнопки ↑ ↓ скрываются, и дальше строку двигать нельзя. Остальные
строки подсвечиваются как «пока не там», под списком — «N of M in place…».
Перемещение любой строки снимает подсветку и текст. Закреплённые строки стоят на
своих местах, остальные переставляются вокруг них; ↑ ↓ перескакивают через
закреплённые. Когда закреплено всё, вместо Check появляется «Well done!». Answer
Key в компонент не встроен: ответ — это авторский порядок `lines`. Блок шаблона
(`lineOrder`, см. [lesson-templates.md](lesson-templates.md)) может добавить ключ
отдельной карточкой.

Сообщения `normalizeLineOrder` — по-русски, для преподавателя: их показывают форма
редактирования, ответ сервера и ошибка генерации.

В review-редакторе (`settings.onSave`) рядом с заголовком есть кнопка ✎: задание
сменяется формой, ✓ сохраняет, «Отмена» и Escape возвращают задание. В форме —
заголовок, инструкция, для диалога имена двух собеседников (первый слева, второй
справа) и строки в правильном порядке с подписью, что ученик увидит их
перемешанными. У строки — текст (поле в две строки, растёт с текстом), для диалога
выбор говорящего, ↑ ↓ и ×; ниже «+ строка» (новая реплика достаётся собеседнику,
который не говорил последнюю строку). Кнопки не дают выйти за 3–8 строк; остальное
(пустые и повторяющиеся тексты, длины, собеседник без реплик) проверяет
`normalizeLineOrder`, ошибка показывается над формой. Вид задания в форме не
меняется. Id строк сохраняются, новые получают свободные `line-N`.
`PATCH /api/lesson-drafts/:id/components/lineOrder/:componentId` принимает `title`,
`instruction`, `speakers` (только для диалога) и `lines`, проверяет владельца и
статус review и сохраняет нормализованное задание. После сохранения задание
пересобирается с новой раскладкой. На занятии `onSave` не передаётся, и формы нет.

В живом классе порядок строк перемешивается один раз на занятие и хранится в
`_layouts` (`{ order }`); перемешанный порядок никогда не совпадает с правильным.
Участники получают `presentation`: `{ type, id, title, instruction, look,
speakers?, lines: [{ id, text, speakerId? }], answerKey: [lineId] }`, где `lines`
идут в порядке раскладки, а `answerKey` — id строк в правильном порядке.

Общее состояние: `{ order, locked, check }`. `order` — текущая расстановка (пока
её нет, действует порядок раскладки); `locked` — id закреплённых строк в порядке
позиций; `check` — последняя проверка `{ id?, sequence, correct, total, stale? }`,
где `correct` — сколько строк на местах. `stale: true` ставит перемещение после
проверки: её результат больше не описывает расстановку, подсветка «пока не там»
снимается. Упражнение завершено, когда закреплены все строки.

Действия (ученик и преподаватель):

- `move-line` с `itemId` и `toIndex` — поставить незакреплённую строку на позицию
  `toIndex` среди незакреплённых мест (0 — первое свободное место). Закреплённые
  строки не сдвигаются.
- `check-order` с необязательным `checkId` — закрепить все строки на правильных
  местах; `check.sequence` растёт.

После завершения оба действия отклоняются. Во время перетаскивания строки
переставляются только у перетаскивающего; в общее состояние уходит одно
`move-line` при отпускании. Если в это время другой участник передвинул строку
или проверка закрепила строки, перетаскивание отменяется. Пока строку держат у верхнего или нижнего
края видимой области, прокручивается ближайший прокручиваемый предок списка (панель
этапа на занятии) или окно, тем быстрее, чем ближе к краю. Перестановки другого
участника строки проходят плавно (с учётом `prefers-reduced-motion`). Анимация
результата проверки запускается по новой проверке, её видят оба участника; при
открытии уже проверенного задания она не проигрывается. Сброс стадии очищает
состояние, раскладка остаётся прежней.

## Fast Words

`fastWords` — «Быстрые слова»: появляется и звучит слово, ученик нажимает на его
картинку среди других, пока не кончилась полоса времени.

```json
{
  "type": "fastWords",
  "id": "fast-words",
  "title": "Fast Words",
  "instruction": "Listen to the word and press its picture. Be quick!",
  "questions": 20,
  "items": [
    { "id": "word-1", "word": "alarm clock", "imagePrompt": "An alarm clock in the centre…", "imageSrc": "/…/clock.webp" }
  ]
}
```

- `questions` — вопросов в игре, 10–40. Слова идут по кругу, на экране от 3 до 6
  картинок: к концу игры больше.
- `items` — 4–12 разных слов, `word` до 40 символов. `imageSrc` появляется после
  генерации; пока картинки нет, на её месте написано слово.

Перед игрой выбирают Fast (со временем) или Slow (без времени). В Fast полоса
убывает, верный ответ её пополняет, а к концу игры она убывает быстрее; если долго
не отвечать, лишние картинки по одной исчезают. Верный ответ — 100 очков, с пятого
подряд 150, ошибка — минус 50.

На занятии игра общая: нажимать могут все, считается первый ответ. Слово само
звучит только у ученика, иначе в звонке было бы эхо; преподаватель слышит его,
если нажмёт на слово. Говорит английский голос браузера; если такого голоса нет,
игра идёт без речи. Под доской у преподавателя есть «Темп игры»: 40–200 % с шагом
20 %, меняется и во время игры; ученик этой панели не видит, а сервер не примет от
него `set-pace`.

Состояние меняют только действия с серверным временем `at` (`start-game`,
`pick-picture`, `end-time`, `set-pace`, `leave-game`), вопросы выводятся из общей
раскладки `seed` и номера игры. Поэтому доска — функция от состояния и текущего
времени, таймер её только перерисовывает.

В черновике под игрой есть список «Картинки к словам», общий с анаграммами
(`assets/components/item-pictures-editor.js`): промт можно скопировать, картинку —
загрузить, заменить или удалить. Предпросмотр: `/assets/fast-words/`.
