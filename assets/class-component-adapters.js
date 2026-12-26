(() => {
  'use strict';
  const canAnswer = session => session.connected && ['teacher', 'student'].includes(session.role);
  // The teacher of a group gets the class roster and everyone's own work in `state.personal`.
  const personal = (session, key, componentId) => session.students.map(student => ({ id: student.id, name: student.name,
    value: session.state.personal?.[student.id]?.[key]?.[componentId] }));
  function assessmentCounts(session, componentId) {
    const counts = {};
    for (const { value } of personal(session, 'selfAssessments', componentId)) if (value) counts[value] = (counts[value] || 0) + 1;
    return counts;
  }
  const writings = (session, componentId) => personal(session, 'writings', componentId)
    .map(({ value, ...student }) => ({ ...student, writing: value }));
  const adapters = new Map([
    ['videoPlayer', {
      options(component, session) { return { viewerRole: session.role, connected: session.connected, peerPresent: session.peerPresent, sendMedia: session.sendMedia,
        questionAnswers: session.state.videoQuestions?.[component.id] || {}, questionEpoch: session.state.videoQuestionEpochs?.[component.id] || 0,
        onQuestionAnswer: action => session.send(action) }; },
      update(node, component, session) {
        node.setMediaConnection(session.connected, session.peerPresent);
        node.updateQuestionState(session.state.videoQuestions?.[component.id] || {}, session.pendingActions.some(a => a.componentId === component.id && a.type === 'video-question-answer'));
      },
    }],
    ['guidedRoleCards', {
      options: component => ({ presentation: component.presentation }),
    }],
    ['thisOrThat', {
      options(component, session) {
        return {
          selections: session.state.selections[component.id],
          interactive: canAnswer(session),
          onAction: session.send,
        };
      },
      preview(state, action) {
        state.selections[action.componentId] = { ...state.selections[action.componentId], [action.itemId]: action.optionId };
      },
      update(node, component, session) {
        node.updateState(session.state.selections[component.id]);
        node.setInteractive(canAnswer(session));
      },
    }],
    ['markdownCard', {
      options(component, session) {
        return {
          studentVisible: Boolean(session.state.visibleCards?.[component.id]),
          onStudentVisibilityChange: visible => session.send({ type: 'set-visibility', componentId: component.id, visible }),
        };
      },
      preview(state, action) {
        state.visibleCards = { ...state.visibleCards, [action.componentId]: action.visible };
      },
      update(node, component, session) {
        node.updateStudentVisibility(Boolean(session.state.visibleCards?.[component.id]));
        node.setVisibilityInteractive(session.role === 'teacher' && session.connected);
      },
    }],
    ['audioPlayer', {
      options(component, session) {
        return {
          presentation: component.presentation,
          studentVisible: Boolean(session.state.visibleCards?.[component.id]),
          visibilityInteractive: session.role === 'teacher' && session.connected,
          onStudentVisibilityChange: visible => session.send({ type: 'set-visibility', componentId: component.id, visible }),
        };
      },
      preview(state, action) {
        state.visibleCards = { ...state.visibleCards, [action.componentId]: action.visible };
      },
      update(node, component, session) {
        node.updateStudentVisibility(Boolean(session.state.visibleCards?.[component.id]));
        node.setVisibilityInteractive(session.role === 'teacher' && session.connected);
      },
    }],
    ['selfAssessment', {
      options(component, session) {
        return {
          selectedId: session.state.selfAssessments?.[component.id],
          ...(session.students ? { counts: assessmentCounts(session, component.id) } : {}),
          interactive: canAnswer(session) && !session.students,
          onAction: session.send,
        };
      },
      preview(state, action) {
        const next = { ...state.selfAssessments };
        if (action.selectedId == null) delete next[action.componentId];
        else next[action.componentId] = action.selectedId;
        state.selfAssessments = next;
      },
      update(node, component, session) {
        if (session.students) node.updateCounts(assessmentCounts(session, component.id));
        else node.updateState(session.state.selfAssessments?.[component.id]);
        node.setInteractive(canAnswer(session) && !session.students);
      },
    }],
    ['homeworkWriting', {
      options(component, session) {
        const { ACTIONS } = window.HomeworkWritingComponent;
        const send = (type, fields, studentId) => session.send({ type, componentId: component.id, ...fields, ...(studentId ? { studentId } : {}) });
        return {
          writing: session.state.writings?.[component.id],
          ...(session.students ? { students: writings(session, component.id), studentId: session.openedStudentId } : {}),
          interactive: canAnswer(session),
          onWrite: text => send(ACTIONS.write, { text }),
          onSubmit: text => send(ACTIONS.submit, { text }),
          onReopen: () => send(ACTIONS.reopen),
          onReview: (review, studentId) => send(ACTIONS.review, review, studentId),
          onReturn: (review, studentId) => send(ACTIONS.return, review, studentId),
        };
      },
      preview(state, action, component) {
        // An action the newer state no longer allows shows nothing; the server rejects it too.
        // The teacher of a group grades the work of the student the action names.
        const target = action.studentId ? state.personal?.[action.studentId] : state;
        try {
          const writing = window.HomeworkWritingComponent.applyWritingAction(component, target.writings?.[component.id], action);
          target.writings = { ...target.writings, [component.id]: writing };
        } catch {}
      },
      update(node, component, session) {
        if (session.students) node.updateStudents(writings(session, component.id));
        else node.updateState(session.state.writings?.[component.id]);
        node.setInteractive(canAnswer(session));
      },
    }],
  ]);
  for (const type of ['dragWordsInText', 'matchWords', 'sentenceBuilder', 'anagrams', 'spinWheel', 'taskCards', 'fastWords', 'sentenceMatching', 'categorySort', 'lineOrder', 'dropdownChoice', 'fillInBlanks', 'describeAndGuess', 'multipleChoice', 'oddOneOut', 'factOrMyth', 'checkboxChoice', 'gapFill', 'miniSituation', 'sentenceCorrection']) {
    adapters.set(type, {
      options(component, session) {
        return {
          presentation: component.presentation,
          exerciseState: session.state.exercises?.[component.id] || {},
          interactive: canAnswer(session) && (type !== 'sentenceCorrection' || session.role === 'student'),
          onAction: session.send,
          // Timed games count on the server's clock.
          ...(['anagrams', 'fastWords'].includes(type) && session.now ? { now: session.now } : {}),
          ...((type === 'describeAndGuess' || (type === 'gapFill' && (component.presentation || component).studentVisibility === 'controlled')) ? {
            studentVisible: Boolean(session.state.visibleCards?.[component.id]),
            visibilityInteractive: session.role === 'teacher' && session.connected,
            onStudentVisibilityChange: visible => session.send({ type: 'set-visibility', componentId: component.id, visible }),
          } : {}),
        };
      },
      preview(state, action, component) {
        if (action.type === 'set-visibility') {
          state.visibleCards = { ...state.visibleCards, [action.componentId]: action.visible };
          return;
        }
        if (type === 'sentenceBuilder' && !['move-token', 'return-token'].includes(action.type)) return;
        const previous = state.exercises?.[action.componentId] || {};
        let next = previous;
        // Reapply queued actions with the same rules as the component and server.
        if (type === 'sentenceBuilder' || type === 'anagrams' || type === 'spinWheel' || type === 'taskCards' || type === 'fastWords' || type === 'sentenceCorrection' || type === 'gapFill' || type === 'miniSituation' || type === 'dragWordsInText' || type === 'dropdownChoice' || type === 'matchWords' || type === 'sentenceMatching' || type === 'categorySort' || type === 'lineOrder' || type === 'multipleChoice' || type === 'oddOneOut' || type === 'factOrMyth' || type === 'checkboxChoice') {
          try {
            next = window.ExerciseState.apply(component.presentation, previous, action);
          } catch (error) {
            // An action the newer state no longer allows shows nothing; the server rejects it too.
            if (error.statusCode === 409) return;
            throw error;
          }
          state.exercises = { ...state.exercises, [action.componentId]: next };
          return;
        }
        if (action.type === 'select-word') next = { ...previous, selectedId: action.itemId };
        if (action.type === 'type-answer' || action.type === 'choose-word') {
          const answer = previous.answers?.[action.itemId];
          next = { ...previous, answers: { ...previous.answers, [action.itemId]: {
            value: action.value, status: answer?.value === action.value ? answer.status : 'pending',
          } } };
        }
        if (action.type === 'set-crossed') next = { ...previous, crossed: { ...previous.crossed, [action.itemId]: action.crossed } };
        state.exercises = { ...state.exercises, [action.componentId]: next };
      },
      update(node, component, session) {
        node.updateState(session.state.exercises?.[component.id] || {}, {
          feedback: session.feedback,
          pending: session.pendingActions?.some(action => action.componentId === component.id && (['sentenceBuilder', 'anagrams', 'spinWheel'].includes(type) || action.type === 'match-word')),
        });
        node.setInteractive(canAnswer(session) && (type !== 'sentenceCorrection' || session.role === 'student'));
        if (type === 'describeAndGuess' || (type === 'gapFill' && (component.presentation || component).studentVisibility === 'controlled')) {
          node.updateStudentVisibility(Boolean(session.state.visibleCards?.[component.id]));
          node.setVisibilityInteractive(session.role === 'teacher' && session.connected);
        }
      },
    });
  }
  adapters.set('cardRow', {
    options(component, session) {
      return { presentation: component.presentation,
        componentOptions: child => window.ClassComponentAdapters.options(child, session) };
    },
    update(node, component, session) {
      for (const child of window.ComponentTree.childComponentsOf(component)) {
        const childNode = node.componentNodes.get(child.id);
        if (childNode) window.ClassComponentAdapters.update(childNode, child, session);
      }
    },
  });
  adapters.set('messageThread', adapters.get('cardRow'));
  window.ClassComponentAdapters = {
    options(component, session) {
      return { viewerRole: session.role, showImagePrompts: false, ...adapters.get(component.type)?.options(component, session) };
    },
    preview(component, state, action) { adapters.get(component.type)?.preview?.(state, action, component); },
    update(node, component, session) { adapters.get(component.type)?.update?.(node, component, session); },
  };
})();
