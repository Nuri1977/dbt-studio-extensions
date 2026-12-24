'use strict';
// Code the Google Forms config cannot say on its own: small template
// functions, no requests.
//
// formIds / badFormIds: the Form IDs setting takes IDs or the form's edit
// links (https://docs.google.com/forms/d/<form ID>/edit), separated by
// commas, spaces or new lines. A responder link (/forms/d/e/<ID>/viewform)
// carries a different ID that the Forms API does not take, so those are
// named back to the user instead of being read.
//
// itemsOf / questionsOf / answersOf turn a form's items, and a page of
// responses, into one record per item, per question (a grid has one
// question per row) and per answer, since the API nests them.

const EDIT_LINK = /\/forms\/d\/([A-Za-z0-9_-]{10,})/;
const RESPONDER_LINK = /\/forms\/d\/e\//;
const PLAIN_ID = /^[A-Za-z0-9_-]{10,}$/;
// Responder IDs (the /d/e/ ones) start like this; edit IDs do not.
const RESPONDER_PREFIX = /^1FAIpQL/;

const entries = (text) => String(text ?? '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);

const parse = (entry) => {
  if (RESPONDER_LINK.test(entry)) return { bad: entry };
  const link = EDIT_LINK.exec(entry);
  const id = link ? link[1] : PLAIN_ID.test(entry) ? entry : null;
  if (!id || RESPONDER_PREFIX.test(id)) return { bad: entry };
  return { id };
};

// The form IDs of the setting, in order, without repeats ([] when empty).
const formIds = (text) => [...new Set(entries(text).map(parse).filter((p) => p.id).map((p) => p.id))];

// The entries that are not a form ID or edit link, joined (null when none).
const badFormIds = (text) => {
  const bad = entries(text).map(parse).filter((p) => p.bad).map((p) => p.bad);
  return bad.length ? bad.join(', ') : null;
};

const KINDS = ['questionItem', 'questionGroupItem', 'pageBreakItem', 'textItem', 'imageItem', 'videoItem'];
const kindOf = (item) => KINDS.find((k) => item && item[k] !== undefined) || null;

// One record per item, with its place in the form (from 0).
const itemsOf = (items) => (Array.isArray(items) ? items : []).map((item, position) => ({ ...item, position, kind: kindOf(item) }));

// What kind of question it is, in one word.
const typeOf = (q, grid) => {
  if (q.choiceQuestion) return q.choiceQuestion.type || 'CHOICE_TYPE_UNSPECIFIED';
  if (q.textQuestion) return q.textQuestion.paragraph ? 'PARAGRAPH_TEXT' : 'TEXT';
  if (q.scaleQuestion) return 'SCALE';
  if (q.dateQuestion) return 'DATE';
  if (q.timeQuestion) return 'TIME';
  if (q.fileUploadQuestion) return 'FILE_UPLOAD';
  if (q.ratingQuestion) return 'RATING';
  if (q.rowQuestion) return grid && grid.columns && grid.columns.type === 'CHECKBOX' ? 'GRID_CHECKBOX' : 'GRID_RADIO';
  return null;
};

const optionsOf = (choice) => (choice && Array.isArray(choice.options) ? choice.options.map((o) => (o.isOther ? '__other_option__' : o.value)) : null);

// One record per question: a question item's question, and each row of a
// grid (questionGroupItem). Items without questions are left out.
const questionsOf = (items) =>
  itemsOf(items).flatMap((item) => {
    const base = { item_id: item.itemId, position: item.position, item_title: item.title ?? null, item_description: item.description ?? null };
    if (item.questionItem && item.questionItem.question) {
      const q = item.questionItem.question;
      return [{ ...base, question: q, question_id: q.questionId, row_title: null, title: item.title ?? null, question_type: typeOf(q), options: optionsOf(q.choiceQuestion), row: null }];
    }
    if (item.questionGroupItem) {
      const group = item.questionGroupItem;
      return (group.questions || []).map((q, row) => ({
        ...base,
        question: q,
        question_id: q.questionId,
        row_title: q.rowQuestion ? q.rowQuestion.title ?? null : null,
        title: q.rowQuestion && q.rowQuestion.title ? `${item.title ?? ''} [${q.rowQuestion.title}]` : item.title ?? null,
        question_type: typeOf(q, group.grid),
        options: optionsOf(group.grid && group.grid.columns),
        row,
      }));
    }
    return [];
  });

// One record per answer of each response: the response's IDs and times
// with the answer's text values, files and grade.
const answersOf = (responses) =>
  (Array.isArray(responses) ? responses : []).flatMap((r) =>
    Object.entries(r.answers || {}).map(([key, a]) => {
      const text = a.textAnswers && Array.isArray(a.textAnswers.answers) ? a.textAnswers.answers.map((t) => t.value) : null;
      const files = a.fileUploadAnswers && Array.isArray(a.fileUploadAnswers.answers) ? a.fileUploadAnswers.answers : null;
      return {
        response_id: r.responseId,
        question_id: a.questionId || key,
        create_time: r.createTime ?? null,
        last_submitted_time: r.lastSubmittedTime ?? null,
        value: text && text.length ? text[0] : files && files.length ? files[0].fileName ?? null : null,
        values: text,
        value_count: text ? text.length : files ? files.length : 0,
        file_uploads: files,
        grade: a.grade ?? null,
      };
    }));

module.exports = { formIds, badFormIds, itemsOf, questionsOf, answersOf };
