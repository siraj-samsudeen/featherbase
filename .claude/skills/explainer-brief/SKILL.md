---
name: explainer-brief
description: Use when the owner asks for a change: offer a brief, turn their problem dump into problem, output and done-when, plan checkpoints, then fill the same page in as the hand-off. Produces a published HTML page.
---

# Explainer Brief

One page per change, written twice. Before any code, it is the **brief**: a forecast of the problem, the decisions and the tests, which the owner reads instead of a plan. After the build, it is the **explainer**: the same page filled in with what was actually built and how well. Where the build departed from the forecast, mark the change rather than rewriting the forecast silently.

The page has two readers in one. A learner needs to understand the change. An owner needs to see where the work stands, what was decided, and whether the design is right. Serve both on the same page.

For explaining any existing diff, branch or PR with no work to forecast, use Explain Diff HTML instead, where it is installed.

## Intake: how a change starts

When the owner asks for a change, follow these steps in order, one question at a time.

1. **Offer the brief.** Ask: "Should we build an explainer brief for this?" Recommend yes for design-shaping work (new data models, naming, architecture, permissions, business rules, anything where the owner's input could change the answer). Recommend no for a small fix; a small fix gets only the explainer at the end. The owner decides.
2. **Take the dump.** If yes, ask the owner to describe the problem in their own words, in any form: a voice note, a list, a paragraph. Don't interrupt it with questions.
3. **Play it back as three blocks**, in plain words, and ask the owner to correct them:
   - **The problem**: what is wrong or missing today, and for whom.
   - **The final output**: what the owner will have in hand when this is finished.
   - **Done when**: numbered acceptance criteria, each one something a person can check.
   Show anything you inferred instead of heard as a guess. Fix the three blocks until the owner agrees.
4. **Ask how they will test it.** Ask: "How will you check that it's done?" Offer a recommendation, for example: try it on screen as a given person, run a given report, compare a number. Their answer becomes the acceptance checks, and each check maps to a planned test.
5. **Agree the reviews before the finish.** If the repository's process already has review stops (approval of a proposal, specs or design, UI mockups, a verifier, review videos), list those as the route and ask only whether the owner wants an extra stop; dropping one of the repository's stops is the repository's rule to change, not this skill's. Otherwise offer the ones that fit and recommend some: a UI review (mockups before code), an architecture or design review (the decision cards), a data model review, a test plan review, or none. Each stop is a point where the page is updated and the owner reviews it before work goes on.
6. **Lay out the route.** From those answers, build the page's route: Problem, Output, Done when, then each chosen checkpoint in order, then Build, then Explainer. Show the route as a strip at the top of the page, with where the work is now highlighted, so a newcomer can see where the work stands and what comes next.
7. **Grill the rest.** Ask about the remaining open decisions one question at a time, each with a recommended answer. Fold each answer back into the page.

Start building only when the three blocks are agreed and the checkpoints before Build have passed.

## One source of truth

When the repository has its own process (issues, OpenSpec changes, plans, ADRs), the brief is a view over those files, never a second plan. The intake writes the three blocks into them: the problem into the issue, the final output into the proposal or plan, and each done-when check into the issue's checklist and then into a spec scenario or test. The decision cards present the design decisions recorded there. When the owner comments on the page, change the file first and then the page. The repository's own skills and rules decide what is approved when; this skill decides only how it is shown.

## Page shape: summary first, everything else folded

The owner may be in a hurry. The page opens with a two-minute summary, and every section after it is a folded `<details>` with a one-line gist in its summary line, so the reader opens only what they need. Links from the summary open the fold they point into.

1. **Header**: what this is, one status pill (where the work is: forecast, on a branch, on main with the commit, CI state) and a count of things open with the owner. Under it, the **route strip** from the intake, with the current stop highlighted.
2. **In two minutes** (always open): a box holding
   - the three agreed blocks: the problem, the final output, and done when, each criterion marked met, partly met or not yet;
   - before and after pictures (in the brief: the before and a mockup of the after);
   - the big decisions, one line each, linking to their cards;
   - the one piece of code that matters (the contract a caller writes), in a `<pre>`;
   - the three tests that matter most, each named with what it proves from the user's side;
   - what is still open with the owner, and the weakest spots.
3. **The problem and the requirement**: start from the problem, before any implementation. Pictures of the current state, then the asks in the owner's own words, numbered.
4. **Background: from problem to code**: what to know and agree on before the design. A deep background for beginners (say it can be skipped), then a narrow background directly relevant to the change. Explore the surrounding code broadly for this. Then the **intuition**: the essence of the change with concrete toy data, figures and diagrams.
5. **The decisions**: see below.
6. **Before and after, on screen**: real screenshots of the running app, taken headless, each with a caption that says what to notice. For a change to how something feels (a transition, a load), film a few frames and show the telling one. In the brief: mockups.
7. **The code**: a high-level walkthrough of the changes, grouped and ordered as a story. In the brief: an outline, meaning the interface a caller sees and which modules change.
8. **Is the code well made** (verdict 2 of 2; explainer only).
9. **Verification and test quality**. In the brief: the planned tests, each named at the interface with what it proves from the user's side.
10. **Critical review** (explainer only).
11. **Status, and did we build what was asked** (verdict 1 of 2; explainer only).
12. **Quiz** (explainer only).

Scale every section to the size of the change, and drop a section that has nothing to say.

## The decisions

Give each big decision a card. The card leads with:
- the question;
- a **comparison grid**: options as columns (the chosen one highlighted), criteria that matter to the owner as rows, cells ✓ / ✗ / ~;
- a one-line **verdict**: which option and why, in plain words.

Fold the full detail under the grid ("Full options, pros and cons, why, and how it was checked"):
- every option that was really on the table, each with its pros and cons;
- which was chosen and why;
- how it was checked (name the tests and say what each one does from the user's side);
- what would make us revisit it;
- "Designed twice?": whether the alternatives were actually designed, or only listed. For the biggest decision, sketch at least one alternative interface in code, and compare the two by how much they give the caller for how little the caller must learn.

In the brief, the card carries a recommendation instead of a verdict, and the "how it was checked" line names the planned test.

Batch the small decisions into one folded table: the decision, the choice, the alternative, why, and how it was checked.

## Verdict 1: did we build what was asked

Keep this verdict apart from verdict 2, because well-made code can still build the wrong thing.
- List what the owner asked for, in their words, and say whether each is built, partly built or missing.
- Then list what was built but not asked for, and what was done wrong and then fixed.
- Then the status line: where the work is and what comes next, anything waiting on the owner, and answers to questions they asked during the work.

## Verdict 2: is the code well made

Judge the code before and after the change:
- **Deep vs shallow modules** (Ousterhout, *A Philosophy of Software Design*). Judge depth by leverage, not line counts: how much behaviour a caller gets for how little it must learn.
- **The deletion test.** Imagine deleting each new or changed module. If complexity reappears in its callers, the module earns its keep. If the complexity simply vanishes, it was only passing things through.
- **Easy to change** (*The Pragmatic Programmer*). How many places change for a typical change, before and after?
- Name the weak spots too: modules doing several jobs, one module with two modes, hidden coupling, a second source of truth.

## Verification and test quality

Explain how the change was verified, layer by layer, including the CI runs with links and anything that failed and why. Then judge the tests:
- **The interface is the test surface.** Does each test act only through what its user sees (the screen for a page, the public call for a module), so it survives a rewrite that keeps the behaviour? Name every test that reaches past that point.
- **MECE** (mutually exclusive, collectively exhaustive) over the change's promises. List the overlaps (one promise tested in several places) and the gaps (promises with no test).
- Watch for **tautological tests**, where the expected value is computed the same way the code computes it.
- **Mechanical rules become checks.** For each rule the change relies on, say whether a check enforces it, the design makes it impossible to break, or only a sentence in the docs states it. Flag rules that a tool could check but nothing does.

## Critical review

Does the whole design, earlier work plus the new piece, make sense? Would another design be better? How do comparable products do it? Name them, and only claim what you know. What is missing, and what is unknown? What would improve the user experience, and the developer experience (ease of change)? Label each point Fix now, Next, Watch or Done.

## Quiz

Five questions that test the reader's knowledge of this change. Medium difficulty: hard enough that you need to understand the substance to answer them, but not gotchas. The goal is to help the reader make sure they have actually understood. Present them as interactive multiple-choice questions; when the reader clicks, say whether they were right and give feedback.

## Format

- Output a single self-contained HTML file with CSS and JavaScript. One long page with section headers; the summary box serves as the table of contents. Don't use tabs for the top-level structure. Basic responsive styling so it can be read on a phone.
- Put the file in a global place outside the code repo, and start the filename with today's date in `YYYY-MM-DD-` format, for example `/tmp/2026-01-12-explainer-brief-<slug>.html`.
- Publish the page as an Artifact and link it in the reply. A new page is private; when reviewers other than the owner must read it, tell the owner to share it from the page's Share menu. Keep the same URL from brief to explainer and update it as the work moves on. When the owner comments on the page, answer on the page and also in the thread or chat, so they can reply in either place. Resolve a comment thread once its point is addressed; leave it open while an answer from the owner is still pending.
- Give CSS classes for new parts of the page names that no existing part uses; a reused class name silently restyles the other part.
- Before publishing, render the page headless at desktop and phone width: no page errors, no sideways scroll, and every fold and summary link opens.

## Writing

- Write with the clarity and flow of Martin Kleppmann, engaging and in classic style. Transitions between sections should be smooth.
- Lead each section with its conclusion. Explain any word coined during the work, or replace it.
- Don't claim something works unless a check showed it; say when something is a guess.
- In a public repository, use made-up examples only.

## Diagrams

- Pick a small number of diagram families and reuse them throughout. Useful kinds:
  - a very simplified version of the UI the user sees, to explain UI changes;
  - a system diagram showing data flow or communication between components, with example data.
- Don't use ASCII diagrams. Use simple HTML designs for diagrams, HTML lists for lists of things.
- For code blocks, always use `<pre>` tags. A custom styled div **must** have `white-space: pre-wrap` in its CSS, or the browser collapses all newlines. Before saving, scan each code block and confirm its CSS includes `white-space: pre` or `pre-wrap`.
- Use callouts for key concepts or definitions and important edge cases.

## In featherbase

The brief sits in front of the `issue-workflow` and `change-modes` skills and changes none of their stops.

| Brief | Kept in |
|---|---|
| The owner's dump, and the problem | The issue's "What happened"; the proposal's why |
| The final output | The proposal's what changes |
| Done when | The issue's agreed design checklist; then the specs' Gherkin scenarios, so each check runs as a test |
| How the owner will test it | The spec scenarios, the issue's review route, the review videos |
| Decision cards | `design.md` (and an ADR where one is due) |
| Planned tests | `tasks.md` |
| Reviews on the route | Proposal, specs and design approval; for UI, the mockups and the verifier; the review videos |
| The explainer | Linked from the PR body, or the issue hand-off |

The intake files the issue (with its rating) and starts the OpenSpec change; grill-me's one-decision-per-question still drives each artifact. The page is the readable view of all of it, refreshed at each stop on the route.
