// Run after npm run build with TEST_DATABASE_URL pointing at a disposable test server.
// All provider and application-form traffic is intercepted; the real account/database is unused.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { chromium } from 'playwright-core';
import { getDocumentProxy } from 'unpdf';
import { buildApp } from '../apps/server/src/app.ts';
import { createAccount } from '../apps/server/src/auth.ts';
import { createTestDatabase } from '../apps/server/src/testing/database.ts';
import { chatCompletion, fakeDeepSeek } from '../apps/server/src/testing/deepseek.ts';
import { toolUrls } from '../apps/server/src/tools/provider.ts';
import { fakeGreenhouse } from '../apps/server/src/testing/greenhouse.ts';
import { readPdf } from '../apps/server/src/documents/pdf.ts';
import { documentPieces } from '../apps/server/src/rules/document.ts';
import { pdfTextProblems } from '../apps/server/src/rules/pdf.ts';
import { resumeSystemPrompt, coverLetterSystemPrompt } from '../apps/server/src/drafts/write.ts';
import { matchSystemPrompt } from '../apps/server/src/matching/match.ts';
import { interviewSystemPrompt } from '../apps/server/src/interviews/routes.ts';
import { runnerApi } from '../apps/runner/src/api.ts';
import { runTask } from '../apps/runner/src/task.ts';
import { greenhouseFormHtml, greenhouseConfirmationHtml } from '../apps/runner/src/testing/page.ts';

const output = resolve('scratch/t31');
await mkdir(output, { recursive: true });
const origin = 'http://127.0.0.1:33131';
const secret = 't31-made-up-secret-at-least-32-characters';
const account = { name: 'Sample', email: 'sample@example.test', password: 'made up test password' };
const jobTitle = 'Integration Developer';
const factText =
  'Implemented C#/.NET REST API endpoints and event handling for an Azure inventory system.';
const letterEvidence =
  'For an Azure inventory system, I implemented event handling and C#/.NET REST API endpoints.';
const inventory =
  'The Azure inventory system used Azure Event Hubs to update stock across warehouses.';
const result = 'The Northwind Logistics team reduced stock reconciliation time by about 30%.';
const recentRole = 'Software Developer, Northwind Logistics, 2021-03 – 2024-06';
const earlierRole = 'Junior Developer, Example Studio, 2019-01 – 2021-02';
const purpose = 'You will use Azure Logic Apps to maintain inventory integrations.';
const must = 'Experience building C#/.NET REST APIs is required.';
const preferred = 'Hands-on experience with Azure Functions is a plus.';
const jd = `${purpose} ${must} ${preferred} Full-time in Helsinki. Work in English.`;
const board = fakeGreenhouse({ example: [{ id: 7, title: jobTitle, content: jd }] });
const model = fakeDeepSeek(async () => {
  const request = model.requests.at(-1).body.messages;
  const system = request[0].content;
  const sent = [
    resumeSystemPrompt,
    coverLetterSystemPrompt,
    matchSystemPrompt,
    interviewSystemPrompt,
  ].includes(system)
    ? JSON.parse(request[1].content)
    : null;
  let answer;
  const cited = (text, source = text) => ({
    text,
    facts: [sent.facts.find((fact) => fact.text === source).ref],
  });
  if (system === resumeSystemPrompt) {
    answer = {
      headline: cited('C#/.NET integration development', factText),
      summary: [
        cited(
          'Developed REST API endpoints and event handling for an Azure inventory system.',
          factText,
        ),
      ],
      experience: [
        { title: cited(recentRole), bullets: [cited(factText), cited(result), cited(inventory)] },
        { title: cited(earlierRole), bullets: [] },
      ],
    };
  } else if (system === coverLetterSystemPrompt) {
    answer = {
      paragraphs: [
        [
          { about: 'other', text: `I am applying for the ${jobTitle} role.` },
          { about: 'me', ...cited(letterEvidence, factText) },
        ],
        [
          { about: 'me', ...cited(inventory) },
          {
            about: 'job',
            text: 'The role involves maintaining inventory integrations with Azure Logic Apps.',
            quote: purpose,
          },
        ],
        [{ about: 'other', text: 'I would be glad to discuss how I could contribute.' }],
      ],
    };
  } else if (system === matchSystemPrompt) {
    answer = {
      requirements: sent.requirements.map(({ ref, kind }) => ({
        ref,
        outcome: kind === 'must' ? 'met' : 'unknown',
        facts: kind === 'must' ? cited(factText).facts : cited(inventory).facts,
        note:
          kind === 'must'
            ? 'The fact describes API development.'
            : 'The inventory system shows related event-driven work. Azure Functions experience is unconfirmed.',
      })),
    };
  } else if (system === interviewSystemPrompt) {
    const material = sent.sources.find((source) => source.kind === 'material').ref;
    answer = {
      technical: [{ text: 'How would you design the service?', sources: ['J1'] }],
      projects: [{ text: 'What tradeoffs did you make?', sources: [material] }],
      stories: [
        {
          title: 'Service project',
          situation: null,
          task: null,
          action: factText,
          result: null,
          missing: ['What changed?'],
          sources: [material],
        },
      ],
      interviewer: [{ text: 'How does the team review changes?', sources: ['J1'] }],
    };
  } else {
    answer = {
      responsibilities: [
        { text: 'Maintain inventory integrations with Azure Logic Apps.', quote: purpose },
      ],
      requirements: [
        { kind: 'must', text: 'Experience building C#/.NET REST APIs', quote: must },
        { kind: 'nice', text: 'Hands-on experience with Azure Functions', quote: preferred },
      ],
      fields: {},
    };
  }
  return chatCompletion(JSON.stringify(answer));
}, board.fetch);
const searches = [];
const searchResult = {
  title: 'Unverified search title',
  snippet: 'Search preview, not the job text',
  summary: '',
  content: '',
};
const db = await createTestDatabase();
const pool = new Pool({ connectionString: db.url });
const app = buildApp({
  webRoot: resolve('apps/web/dist/web/browser'),
  databaseUrl: db.url,
  authSecret: secret,
  appUrl: origin,
  trustedOrigins: [origin],
  fetch: async (url, init) => {
    if (String(url) === toolUrls.search) {
      searches.push(JSON.parse(String(init.body)));
      return Response.json({
        results: [
          { ...searchResult, url: 'https://boards.greenhouse.io/example/jobs/7?utm_source=test' },
          { ...searchResult, url: 'https://job-boards.greenhouse.io/example/jobs/7' },
          { ...searchResult, url: 'https://www.linkedin.com/jobs/view/7' },
        ],
      });
    }
    assert.notEqual(String(url), toolUrls.fetch, 'No paid Fetch may be sent by job import');
    return model.fetch(url, init);
  },
  deepseekApiKey: 'sk-made-up',
});
let browser;
const checks = [];
const errors = [];
const check = (name) => {
  checks.push(name);
  console.log(name);
};
try {
  await createAccount({ pool, secret, appUrl: origin, trustedOrigins: [origin] }, account);
  await app.listen({ host: '127.0.0.1', port: 33131 });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const api = async (method, path, data) => {
    const response = await page.request.fetch(origin + path, { method, data, headers: { origin } });
    assert(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`);
    return response.status() === 204 ? null : response.json();
  };
  const go = async (path) => {
    await page.goto(origin + path);
    await page.locator('h1').waitFor();
  };
  const click = async (name) => {
    const button = page.getByRole('button', { name, exact: true });
    await button.focus();
    await page.keyboard.press('Enter');
  };
  const action = async (name, path) => {
    const response = page.waitForResponse(
      (r) => new URL(r.url()).pathname === path && r.request().method() === 'POST',
    );
    await click(name);
    const result = await response;
    assert(result.ok(), await result.text());
    return result.json();
  };
  await go('/facts?run=sample#review');
  assert.equal(new URL(page.url()).searchParams.get('next'), '/facts?run=sample#review');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.route(
    '**/api/auth/sign-in/email',
    (route) => route.fulfill({ status: 503, json: { message: 'Temporary sample failure' } }),
    { times: 1 },
  );
  await click('Sign in');
  await page.getByRole('alert').filter({ hasText: 'Signing in failed' }).waitFor();
  await click('Sign in');
  await page.waitForURL(origin + '/facts?run=sample#review');
  await page.getByRole('heading', { name: 'A short guide to your workbench' }).waitFor();
  await click('Skip guide');
  await page.getByText('No facts yet.', { exact: false }).waitFor();
  check('First sign-in, same-credentials retry, deep-link return and skippable guide');

  await page.getByText('Add a fact', { exact: true }).click();
  await page.locator('app-facts form textarea').fill(factText);
  const created = await action('Add', '/api/facts');
  assert.equal(created.current.status, 'proposed');
  assert.equal(created.current.maySendToModel, false);
  assert.equal(created.current.mayUseInMaterials, false);
  await click('Confirm');
  await page
    .getByRole('status')
    .filter({ hasText: 'Confirmed. The saved permissions now apply.' })
    .waitFor();
  await page.locator('.filters select').first().selectOption('all');
  const card = page.locator('app-fact-card').first();
  await card.getByText('Permissions', { exact: true }).click();
  await card.getByLabel('Allow sending to DeepSeek', { exact: true }).check();
  await card.getByLabel('Allow use in materials', { exact: true }).check();
  await card
    .getByText('Usable in materials: yes · Allowed for DeepSeek: yes', { exact: true })
    .waitFor();
  check('New fact defaults off; confirmation and independent permissions through the UI');
  for (const [kind, body] of [
    ['project', inventory],
    ['experience', result],
    ['experience', recentRole],
    ['experience', earlierRole],
  ]) {
    const added = await api('POST', '/api/facts', { kind, body });
    await api('PATCH', `/api/fact-versions/${added.current.id}`, {
      status: 'confirmed',
      maySendToModel: true,
      mayUseInMaterials: true,
    });
  }

  await go('/profile');
  await page.getByLabel('Name', { exact: true }).fill('Sample Person');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page
    .getByLabel('Where you live, as documents should say it (such as a city)', { exact: true })
    .fill('Helsinki');
  await click('Save');
  await page.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
  await api('POST', '/api/sources', { catalogId: 'greenhouse_board', param: 'example' });
  await api('POST', '/api/discovery-runs', {});
  const job = (await api('GET', '/api/jobs')).jobs[0];
  await go('/jobs/' + job.id);
  await page.getByText('Paste original text instead', { exact: true }).click();
  await page.locator('app-paste-text-form textarea').fill(jd);
  await action('Save the text', `/api/jobs/${job.id}/text`);
  const detail = await api('GET', '/api/jobs/' + job.id);
  const snapshot = detail.snapshot.id;
  const summarised = await action('Summarise with DeepSeek', `/api/snapshots/${snapshot}/summary`);
  assert.equal(summarised.snapshot.summary.responsibilities[0].quote, purpose);
  assert.deepEqual(
    summarised.snapshot.requirements.map((requirement) => requirement.kind),
    ['must', 'nice'],
  );
  const matched = await action('Match with my facts', `/api/snapshots/${snapshot}/match`);
  assert.equal(matched.snapshot.requirements[1].evidence.outcome, 'unknown');
  await page.getByText('Transferable experience appears in the current facts above.').waitFor();
  check(
    'Integration Developer JD distinguishes Logic Apps duties from explicit hands-on requirements',
  );

  const drafts = [];
  for (const [kind, name] of [
    ['resume', 'Write a resume'],
    ['cover_letter', 'Write a cover letter'],
  ]) {
    const draft = await action(name, `/api/snapshots/${snapshot}/drafts`);
    drafts.push(draft.id);
    await go('/drafts/' + draft.id);
    await page.locator('app-statement-review').first().waitFor();
    const included = draft.statements.filter((statement) => statement.inDocument);
    if (kind === 'resume') {
      assert.match(included.find((s) => s.section === 'summary').text, /Azure inventory system/);
      assert.deepEqual(
        included.filter((s) => s.line === 'title').map((s) => s.text),
        [recentRole, earlierRole],
      );
      assert.match(included.find((s) => s.text === result).text, /team .*about 30%/);
    } else {
      assert.deepEqual(
        included.filter((s) => s.block === 0).map((s) => s.text),
        [`I am applying for the ${jobTitle} role.`, letterEvidence],
      );
    }
    await page
      .getByRole('link', { name: 'See the finished document and save its PDF', exact: true })
      .click();
    await page.locator('app-document-sheet').waitFor();
    const pdf = await page.pdf({
      path: `${output}/${kind}.pdf`,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
    });
    const printed = await readPdf(pdf);
    assert(printed.ok, printed.reason);
    assert(printed.pages.length <= (kind === 'resume' ? 2 : 1));
    const firstPage = printed.pages[0].items.map((item) => item.text).join(' ');
    assert.match(firstPage, /Azure\s+inventory\s+system/);
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/pdfs') && r.request().method() === 'POST',
    );
    await page
      .getByLabel('Upload the PDF', { exact: true })
      .setInputFiles({ name: kind + '.pdf', mimeType: 'application/pdf', buffer: pdf });
    const response = await saved;
    assert(response.ok(), await response.text());
    assert((await response.json()).pdf);
    await page.getByText('Current PDF', { exact: true }).waitFor();
    await go('/jobs/' + job.id);
  }
  check('Integration evidence leads both documents; the A4 PDFs pass text and bounds checks');

  await action('Read the application form', `/api/jobs/${job.id}/form`);
  for (const [key, answer] of [
    ['first_name', ['Sample']],
    ['last_name', ['Person']],
    ['question_102', ['No']],
    ['question_103', ['One month']],
    ['gdpr_processing_consent_given', ['yes']],
  ]) {
    await api('PUT', `/api/jobs/${job.id}/form/answers/${key}`, { answer });
  }
  const issued = await api('POST', '/api/runner-tokens', { name: 'Acceptance fixture' });
  const runner = runnerApi(new URL(origin), issued.token);
  await go('/jobs/' + job.id);
  await action('Fill in the form with the runner', `/api/jobs/${job.id}/fill`);
  const task = await runner.claim();
  assert(task);
  let posts = 0;
  let formPage;
  const running = runTask(task, {
    api: runner,
    signal: AbortSignal.timeout(60_000),
    pollMs: 100,
    log: (line) => console.log('Runner:', line),
    open: async () => {
      const context = await browser.newContext();
      await context.route('**/*', (route) => {
        assert.equal(new URL(route.request().url()).hostname, 'job-boards.greenhouse.io');
        if (route.request().method() === 'POST') {
          posts++;
          return route.fulfill({ json: {} });
        }
        return route.fulfill({
          contentType: 'text/html',
          body: new URL(route.request().url()).pathname.endsWith('/confirmation')
            ? greenhouseConfirmationHtml
            : greenhouseFormHtml,
        });
      });
      formPage = await context.newPage();
      return formPage;
    },
  });
  // Refresh only this local fixture; the production UI retains its explicit refresh control.
  for (let i = 0; i < 80; i++) {
    const state = (await api('GET', `/api/jobs/${job.id}/fill`)).task?.status;
    if (state === 'filled') break;
    if (state === 'paused') {
      assert.equal(posts, 0);
      await formPage.locator('#country').fill('Finland');
      await formPage.getByText('Finland +358', { exact: true }).click();
      await formPage.getByLabel('Finland', { exact: true }).check();
      await formPage.locator('[id="question_105[]"]').fill('English');
      await formPage.getByText('English', { exact: true }).click();
      await go('/jobs/' + job.id);
      await click('Continue');
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  await go('/jobs/' + job.id);
  await page.getByRole('button', { name: 'Approve and submit', exact: true }).waitFor();
  assert.equal(posts, 0);
  assert(await page.locator('app-job-fill .fields').isVisible());
  await click('Approve and submit');
  await running;
  assert.equal(posts, 1);
  const application = (await api('GET', `/api/jobs/${job.id}/fill`)).application;
  assert.equal(application.status, 'submitted');
  check(
    'Actual runner fills a fully intercepted Chrome form, previews first, submits once after UI approval',
  );

  await go('/applications/' + application.id);
  await page.getByRole('heading', { name: new RegExp(jobTitle) }).waitFor();
  const record = await api('GET', '/api/applications/' + application.id);
  for (const file of record.files) {
    const bytes = await (
      await page.request.get(origin + '/api/application-files/' + file.id)
    ).body();
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
  }
  await go(`/applications/${application.id}/interview`);
  await action('Generate interview practice', `/api/applications/${application.id}/interview`);
  await page
    .getByLabel('Your additions and practice notes — to confirm', { exact: true })
    .fill('Private sample note');
  await click('Save notes');
  await page.getByRole('status').filter({ hasText: 'Notes saved.' }).waitFor();
  assert.equal(model.requests.length, 5);
  assert(!JSON.stringify(model.requests).includes(account.email));
  assert(!JSON.stringify(model.requests).includes('Private sample note'));

  const sourcesBeforeSearch = (await api('GET', '/api/sources')).sources;
  await go('/jobs');
  await page.getByRole('link', { name: 'Search for job links', exact: true }).click();
  await page.getByLabel('Role', { exact: true }).fill('Engineer');
  await page.getByLabel('Location', { exact: true }).fill('Helsinki');
  const found = await action('Search with DeepSeek', '/api/job-searches');
  assert.equal(found.candidates.length, 1);
  assert.equal(found.ignored.length, 2);
  assert.equal(found.costUsd, 0.00075);
  assert.equal(searches.length, 1);
  assert.deepEqual(Object.keys(searches[0]).sort(), ['count', 'need_content', 'query']);
  assert(!JSON.stringify(searches).includes(account.email));
  assert(!JSON.stringify(searches).includes('Private sample note'));
  await page.getByText('Search snippet · not verified', { exact: true }).waitFor();
  const duplicateResponse = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/jobs/import-link' && r.request().method() === 'POST',
  );
  await click('Verify and save job');
  const duplicate = await duplicateResponse;
  assert.equal(duplicate.status(), 409);
  assert((await duplicate.json()).jobs.some((candidate) => candidate.id === job.id));
  await page.getByRole('link', { name: 'Open ' + job.title, exact: true }).waitFor();
  const verified = await action('Create another imported job', '/api/jobs/import-link');
  assert.notEqual(verified.id, job.id);
  assert.equal(verified.snapshot.text, jd);
  assert.equal(verified.snapshot.readings[0].method, 'greenhouse_board');
  assert.equal(verified.snapshot.readings[0].requestedUrl, found.candidates[0].url);
  assert.deepEqual((await api('GET', '/api/sources')).sources, sourcesBeforeSearch);
  await page.getByRole('link', { name: 'Open saved job and review criteria', exact: true }).click();
  await click('Edit details');
  const details = page.locator('app-job-details-form');
  await details.getByLabel('Company (optional)', { exact: true }).fill('Corrected Example Co');
  await details.getByLabel('Location (optional)', { exact: true }).fill('Espoo');
  const detailsResponse = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === `/api/jobs/${verified.id}/details` &&
      r.request().method() === 'PUT',
  );
  await click('Save details');
  assert((await detailsResponse).ok());
  const corrected = await api('GET', `/api/jobs/${verified.id}`);
  assert.equal(corrected.company, 'Corrected Example Co');
  assert.equal(corrected.location, 'Espoo');
  assert.deepEqual(corrected.snapshot, verified.snapshot);
  const listedCorrection = (await api('GET', '/api/jobs')).jobs.find(
    (candidate) => candidate.id === verified.id,
  );
  assert.equal(listedCorrection.company, corrected.company);
  assert.equal(listedCorrection.location, corrected.location);
  check(
    'Imported job details persist in detail and list without changing the original snapshot; duplicates link to existing jobs and require explicit creation',
  );
  await page.getByText('Successful link reads (up to 20 most recent)', { exact: true }).click();
  await page.getByText('Requested link: ' + found.candidates[0].url, { exact: true }).waitFor();
  check(
    'T33: manual paid search uses only explicit terms, merges aliases and rejects unselected domains; official verification saves original text and immutable provenance without changing sources',
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `${output}/t33-provenance-${width}.png`, fullPage: true });
  }
  await go('/jobs/paste');
  const method = page.getByLabel('Reading method', { exact: true });
  assert.equal(await method.inputValue(), 'direct');
  assert(
    await method.locator('option[value="deepseek_fetch"]').evaluate((option) => option.disabled),
  );
  const disabledFetch = await page.request.post(origin + '/api/jobs/import-link', {
    headers: { origin },
    data: { url: found.candidates[0].url, method: 'deepseek_fetch' },
  });
  assert.equal(disabledFetch.status(), 409);
  assert((await disabledFetch.json()).message.includes('No paid Fetch request was sent'));
  assert.equal(Number((await pool.query('select count(*) as n from tool_call')).rows[0].n), 1);
  assert.equal(model.requests.length, 5);
  check(
    'T33: unavailable Fetch is disabled in the real browser and rejected by the server without provider traffic or fee reservation',
  );

  check(
    'Frozen application files retain SHA-256; interview uses frozen materials; private notes/contact excluded',
  );

  const paths = [
    '/',
    '/jobs',
    '/jobs/paste',
    '/jobs/alerts',
    `/jobs/${job.id}`,
    '/runs',
    '/applications',
    `/applications/${application.id}`,
    `/applications/${application.id}/interview`,
    ...drafts.flatMap((id) => [`/drafts/${id}`, `/drafts/${id}/document`]),
    '/facts',
    '/profile',
    '/answers',
    '/criteria',
    '/sources',
    '/runner',
    '/export',
    '/unknown',
  ];
  for (const width of [1440, 1024, 768, 390, 360])
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      for (const path of paths) {
        await go(path);
        await page.waitForLoadState('networkidle');
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          true,
          `${width} ${theme} ${path}`,
        );
        assert.equal(
          await page.locator('main').evaluate((el) => el === document.activeElement),
          true,
        );
      }
      await page.screenshot({ path: `${output}/workflow-${width}-${theme}.png`, fullPage: true });
    }
  check(
    `${paths.length} populated routes × five widths × light/dark; focus, deep links, reduced motion and overflow`,
  );
  const sources = await api('GET', '/api/sources');
  const longBoardName = 'sampleboard'.repeat(18);
  await page.route(origin + '/api/sources', (route) =>
    route.fulfill({
      json: {
        ...sources,
        sources: sources.sources.map((source) => ({ ...source, param: longBoardName })),
      },
    }),
  );
  for (const width of [320, 360, 900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await go('/sources');
    const label = page.locator('app-catalog-entry label').filter({ hasText: longBoardName });
    await label.waitFor();
    const fits = await label.evaluate((el) => {
      const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const node = texts.currentNode;
        const start = node.textContent.indexOf('Use');
        if (start === -1) continue;
        const word = document.createRange();
        word.setStart(node, start);
        word.setEnd(node, start + 3);
        return word.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight);
      }
      return false;
    });
    assert(fits, `${width}px: the source label must not squeeze “Use” into a vertical column`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.unroute(origin + '/api/sources');
  check('Long board names wrap without squeezing the checkbox label, at four widths');
  const resources = [
    ['/', '/api/facts'],
    ['/facts', '/api/facts'],
    ['/jobs', '/api/jobs'],
    [`/jobs/${job.id}`, `/api/jobs/${job.id}`],
    ...drafts.flatMap((id) => [
      [`/drafts/${id}`, `/api/drafts/${id}`],
      [`/drafts/${id}/document`, `/api/drafts/${id}/document`],
    ]),
    ['/applications', '/api/applications'],
    [`/applications/${application.id}`, `/api/applications/${application.id}`],
    [`/applications/${application.id}/interview`, `/api/applications/${application.id}/interview`],
    ...['profile', 'answers', 'criteria', 'sources', 'runs'].map((name) => [
      '/' + name,
      '/api/' + name,
    ]),
    ['/runner', '/api/runner-tokens'],
  ];
  for (const [width, theme] of [
    [1440, 'light'],
    [360, 'dark'],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    for (const [path, endpoint] of resources) {
      let release;
      const ready = new Promise((resolve) => {
        release = resolve;
      });
      const failure = async (route) => {
        await ready;
        await route.fulfill({ status: 503, json: { message: 'Sample temporary failure' } });
      };
      await page.route(origin + endpoint, failure);
      await page.goto(origin + path);
      await page
        .getByRole('status')
        .filter({ hasText: /Loading/ })
        .first()
        .waitFor();
      release();
      await page.getByRole('alert').first().waitFor();
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${path} error`,
      );
      await page.unroute(origin + endpoint, failure);
      const retried = page.waitForResponse(
        (r) => new URL(r.url()).pathname === endpoint && r.request().method() === 'GET',
      );
      await page
        .getByRole('button', { name: /^(Try again|Retry|Retry loading)$/ })
        .first()
        .click();
      assert((await retried).ok(), path);
      await page
        .getByRole('alert')
        .filter({ hasText: 'Sample temporary failure' })
        .waitFor({ state: 'detached' });
    }
  }
  check(
    `${resources.length} resource routes: loading → error → retry through the real APIs, wide/light and narrow/dark`,
  );
  const touch = await browser.newContext({
    storageState: await page.context().storageState(),
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const touchPage = await touch.newPage();
  await touchPage.goto(origin + '/facts');
  await touchPage.locator('.nav-menu summary').tap();
  await touchPage
    .getByRole('navigation', { name: 'Main', exact: true })
    .getByRole('link', { name: 'Jobs', exact: true })
    .tap();
  await touchPage.getByRole('heading', { name: 'Jobs', exact: true }).waitFor();
  assert.equal(await touchPage.locator('.nav-menu').evaluate((el) => el.open), false);
  await touch.close();
  check('Synthesized mobile touch opens Menu, navigates and closes it');

  const documentUrl = `/api/drafts/${drafts[0]}/document`;
  const printDocument = await api('GET', documentUrl);
  const showDocument = async (overrides) => {
    await page.route(
      origin + documentUrl,
      (route) => route.fulfill({ json: { ...printDocument, ...overrides } }),
      { times: 1 },
    );
    await go(`/drafts/${drafts[0]}/document`);
    await page.locator('app-document-sheet').waitFor();
  };
  const projectTitle = 'Azure inventory integration';
  const projectBullets = [
    'Built the C# REST API for inventory updates.',
    'Implemented event processing for stock changes.',
    'Verified the delivery with an end-to-end integration test.',
    'Documented recovery for delayed messages.',
  ];
  for (const lines of [31, 33, 35, 37]) {
    const blocks = [
      { type: 'name', text: 'Sample Person' },
      { type: 'headline', text: 'Integration Developer' },
      { type: 'heading', text: 'Experience' },
      {
        type: 'bullets',
        items: Array.from({ length: lines }, (_, i) => `Maintained inventory interface ${i + 1}.`),
      },
      { type: 'heading', text: 'Projects' },
      { type: 'entry', text: projectTitle },
      { type: 'bullets', items: projectBullets },
    ];
    await showDocument({ blocks });
    const printed = await readPdf(await page.pdf({ preferCSSPageSize: true }));
    assert(printed.ok);
    assert(printed.pages.length <= 2);
    assert(
      printed.pages.every(
        ({ width, height }) => Math.abs(width - 595.3) < 1 && Math.abs(height - 841.9) < 1,
      ),
    );
    assert.deepEqual(pdfTextProblems(documentPieces(blocks), printed.pages), []);
    const projectPage = printed.pages
      .map((p) => p.items.map(({ text, eol }) => text + (eol ? '\n' : '')).join(''))
      .find((text) => text.includes(projectTitle));
    assert(projectPage, 'Printed project title is present');
    for (const bullet of projectBullets) {
      assert(
        projectPage.includes(bullet),
        `Short project split after ${lines} prior lines: ${bullet}`,
      );
    }
  }
  check('Short projects print intact near A4 page breaks, with the original text and order');

  const longProject = Array.from(
    { length: 20 },
    (_, i) =>
      `Delivery ${i + 1}: Verified recovery from a temporary interruption in the inventory sync. ` +
      'Documented how the support team can trace the affected requests, reconcile stock changes, ' +
      'and confirm that scheduled reconciliations complete after the service recovers.',
  );
  const longProjectBlocks = [
    { type: 'entry', text: projectTitle },
    { type: 'bullets', items: longProject },
  ];
  await showDocument({ blocks: longProjectBlocks });
  const longPdf = await readPdf(await page.pdf({ preferCSSPageSize: true }));
  assert(longPdf.ok && longPdf.pages.length > 1, 'A long project can flow onto the next page');
  assert.deepEqual(pdfTextProblems(documentPieces(longProjectBlocks), longPdf.pages), []);
  const pageText = longPdf.pages.map((p) =>
    p.items
      .map(({ text }) => text)
      .join('')
      .replace(/\s/g, ''),
  );
  assert(
    longProject.every((bullet) =>
      pageText.some((text) => text.includes(bullet.replace(/\s/g, ''))),
    ),
  );
  check('A long project can flow across pages while each bullet stays intact');

  const contacts = [
    { text: 'example.com/averylongportfolioforintegration', href: 'https://example.com/portfolio' },
    { text: 'developer.example/integration-specialist', href: 'https://developer.example/cv' },
    { text: 'GitHub', href: 'https://github.com/sample-integration' },
    { text: 'LinkedIn', href: 'https://www.linkedin.com/in/sample-integration/' },
  ];
  await page.setViewportSize({ width: 360, height: 900 });
  await showDocument({ blocks: [{ type: 'contact', items: contacts }] });
  const renderedContacts = page.locator('app-document-sheet .contact a');
  const linesPerContact = await renderedContacts.evaluateAll((links) =>
    links.map((link) => link.getClientRects().length),
  );
  assert.deepEqual(linesPerContact, [1, 1, 1, 1], 'Contact text wraps between items');
  const linkedPdf = await getDocumentProxy(
    new Uint8Array(await page.pdf({ preferCSSPageSize: true })),
  );
  try {
    const annotations = await (await linkedPdf.getPage(1)).getAnnotations();
    assert.deepEqual(
      annotations.map(({ url }) => url).sort(),
      contacts.map(({ href }) => href).sort(),
    );
  } finally {
    await linkedPdf.loadingTask.destroy();
  }
  check('Contact links wrap between items and the Chrome PDF retains their original URLs');

  for (const [language, heading, body] of [
    ['zh', '项目经历', '开发库存集成服务并验证事件处理。'],
    ['fi', 'Projektit', 'Kehitin varastointegraation ja testasin tapahtumien käsittelyn.'],
  ]) {
    const blocks = [
      { type: 'heading', text: heading },
      { type: 'bullets', items: [body] },
    ];
    await showDocument({ blocks, language });
    const printed = await readPdf(await page.pdf({ preferCSSPageSize: true }));
    assert(printed.ok);
    assert.deepEqual(pdfTextProblems([heading, body], printed.pages), [], `${language} PDF text`);
  }
  check('Chinese and Finnish Chrome PDFs pass the same readable text and bounds checks');
  assert.deepEqual(errors, []);
  await writeFile(
    `${output}/workflow-results.json`,
    JSON.stringify(
      {
        browser: await browser.version(),
        checks,
        errors,
        routes: paths,
        modelRequests: model.requests.length,
        formPosts: posts,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  await app.close();
  await pool.end();
  await db.drop();
}
