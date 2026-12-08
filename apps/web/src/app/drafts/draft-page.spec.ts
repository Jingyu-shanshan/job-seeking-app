import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { CitedFact, Draft, DraftStatement } from '@jsa/shared';
import { DraftPage } from './draft-page';

const draftId = '00000000-0000-4000-8000-000000000001';
const jobId = '00000000-0000-4000-8000-000000000002';

let next = 100;
const fact = (body: string, current = true): CitedFact => ({
  versionId: `00000000-0000-4000-8000-000000000${next++}`,
  factId: `00000000-0000-4000-8000-000000000${next++}`,
  version: 1,
  body,
  current,
});

const role = fact('Backend developer at Acme Oy, 2021-03 – 2024-06');
const invoice = fact('Built the invoice API in Go; cut processing time by about 30%');

function statement(fields: Partial<DraftStatement>): DraftStatement {
  const s = {
    id: `00000000-0000-4000-8000-000000000${next++}`,
    section: 'experience' as const,
    block: 0,
    line: 'bullet' as const,
    about: 'me' as const,
    text: 'Built the invoice API.',
    quote: null,
    facts: [invoice],
    problems: [],
    verbatim: false,
    edited: false,
    included: true,
    ...fields,
  };
  return {
    ...s,
    modelText: fields.modelText ?? s.text,
    inDocument: s.included && s.problems.length === 0,
  };
}

const resume = (fields: Partial<Draft> = {}): Draft => ({
  id: draftId,
  kind: 'resume',
  language: 'en',
  jobId,
  snapshotId: '00000000-0000-4000-8000-000000000003',
  title: 'Payments Engineer',
  company: 'Example Pay',
  createdAt: '2026-10-05T08:00:00.000Z',
  model: 'deepseek-flash',
  costUsd: 0.0012,
  factsSent: 4,
  outdated: [],
  statements: [
    statement({ section: 'headline', line: 'sentence', text: 'Backend developer', facts: [role] }),
    statement({
      section: 'summary',
      line: 'sentence',
      text: 'Builds invoice APIs in Go.',
      facts: [role, invoice],
    }),
    statement({ line: 'title', text: 'Backend developer, Acme Oy', facts: [role] }),
    statement({ text: invoice.body, verbatim: true }),
    statement({
      text: 'Cut processing time by 45%.',
      problems: [{ code: 'number', message: '“45%” is not in the facts it cites.' }],
    }),
    statement({
      text: 'Led the platform team.',
      facts: [],
      problems: [{ code: 'uncited', message: 'It cites none of your facts.' }],
    }),
    statement({ section: 'skills', line: 'title', text: 'Go, PostgreSQL', facts: [] }),
  ],
  ...fields,
});

describe('DraftPage', () => {
  let fixture: ComponentFixture<DraftPage>;
  let http: HttpTestingController;

  const page = () => fixture.nativeElement as HTMLElement;
  const text = (el: Element | null = page()) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const headings = () => [...page().querySelectorAll('h2, h3')].map((h) => text(h));

  async function load(draft: Draft) {
    http.expectOne(`/api/drafts/${draftId}`).flush(draft);
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [DraftPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(DraftPage);
    fixture.componentRef.setInput('id', draftId);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const item = (startsWith: string) =>
    [...page().querySelectorAll('app-statement-review')].find((el) =>
      text(el.querySelector('.text')).startsWith(startsWith),
    )!;
  const check = (startsWith: string) => text(item(startsWith).querySelector('app-statement-check'));
  const buttonIn = (el: Element, label: string) =>
    [...el.querySelectorAll('button')].find((b) => text(b) === label);

  it('identifies the draft output language', async () => {
    await load(resume({ language: 'fi' }));
    expect(text()).toContain('Document language: Suomi');
  });

  it('prompts the reader to check the opening evidence and remove duplicate content', async () => {
    await load(resume());
    const prompts = Array.from(page().querySelectorAll('#draft-overview ul > li'), (item) =>
      text(item),
    );
    expect(prompts).toEqual([
      'Does the opening show your strongest evidence for this role?',
      'Which repeated points can you leave out?',
    ]);
  });

  it('shows every statement where it goes, with what its checks found', async () => {
    await TestBed.inject(Router).navigateByUrl('/?run=sample-run');
    await load(resume());
    expect(text(page().querySelector('h1'))).toBe('Resume draft');
    expect(text()).toContain(
      'For Payments Engineer at Example Pay. Written by deepseek-flash on 5 Oct 2026',
    );
    expect(text()).toContain('from 4 facts, about $0.0012.');
    expect(text()).toContain(
      '7 statements: 5 in the document, 2 left out by the checks. 4 of those in the document are not your fact word for word.',
    );
    expect(headings()).toEqual(['Headline', 'Summary', 'Experience', 'Skills']);
    const links = [...page().querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      '#draft-overview',
      '#draft-headline',
      '#draft-summary',
      '#draft-experience',
      '#draft-skills',
      `/jobs/${jobId}?run=sample-run`,
      `/drafts/${draftId}/document?run=sample-run`,
    ]);

    expect(check('Cut processing time by 45%.')).toContain(
      'Left out: “45%” is not in the facts it cites.',
    );
    expect(check('Led the platform team.')).toContain('Left out: It cites none of your facts.');
    expect(check(invoice.body)).toContain('In the document Your fact word for word.');
    const struck = [...page().querySelectorAll('.out')].map((el) => text(el));
    expect(struck).toEqual(['Cut processing time by 45%.', 'Led the platform team.']);

    const summary = item('Builds invoice APIs in Go.');
    expect(text(summary)).toContain('In DeepSeek’s words: read it against the facts it cites.');
    const restsOn = summary.querySelector('details')!;
    expect(text(restsOn)).toContain(role.body);
    expect(text(restsOn)).toContain('(fact version 1)');
    // How it differs from the cited fact it is closest to.
    expect(text(restsOn)).toContain('How it differs from the fact it is closest to:');
    expect([...restsOn.querySelectorAll('ins')].map((el) => text(el))).toEqual([
      'Builds',
      'APIs',
      '.',
    ]);
  });

  it('links only to existing sections and moves keyboard focus to the heading', async () => {
    await load(resume());
    const nav = page().querySelector('nav[aria-label="Draft sections"]')!;
    const links = [...nav.querySelectorAll('a')];
    expect(links.map((link) => text(link))).toEqual([
      'Overview',
      'Headline',
      'Summary',
      'Experience',
      'Skills',
    ]);
    for (const link of links) {
      expect(page().querySelector(link.hash)).not.toBeNull();
    }
    const target = page().querySelector<HTMLElement>('#draft-experience')!;
    const scroll = vi.fn();
    target.scrollIntoView = scroll;
    links.find((link) => text(link) === 'Experience')!.click();
    await fixture.whenStable();
    expect(document.activeElement).toBe(target.querySelector('h2'));
    expect(scroll).toHaveBeenCalledWith({ behavior: 'instant', block: 'start' });
    expect(text(nav.querySelector('[aria-current="location"]'))).toBe('Experience');
  });

  it('tracks the visible section and disconnects the observer on exit', async () => {
    let notify!: IntersectionObserverCallback;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          notify = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    await load(resume());
    expect(observe).toHaveBeenCalledTimes(5);
    const summary = page().querySelector('#draft-summary')!;
    vi.spyOn(summary, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 128, 300, 200));
    notify(
      [{ target: summary, isIntersecting: true }] as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    );
    await fixture.whenStable();
    expect(text(page().querySelector('.outline [aria-current]'))).toBe('Summary');
    const headline = page().querySelector('#draft-headline')!;
    vi.spyOn(headline, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 128.1));
    notify(
      [{ target: headline, isIntersecting: true }] as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    );
    await fixture.whenStable();
    expect(text(page().querySelector('.outline [aria-current]'))).toBe('Summary');
    const removeListener = vi.spyOn(document, 'removeEventListener');
    fixture.destroy();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(removeListener).toHaveBeenCalledWith('scrollend', expect.any(Function));
  });

  it('omits the outline when there are no statements', async () => {
    await load(resume({ statements: [] }));
    expect(page().querySelector('nav[aria-label="Draft sections"]')).toBeNull();
    expect(text()).toContain('DeepSeek wrote no statements.');
  });

  it('selects a short last section at page end and restores overview at the top', async () => {
    let notify!: IntersectionObserverCallback;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          notify = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    await load(resume());
    const scroller = document.scrollingElement ?? document.documentElement;
    const top = vi.spyOn(scroller, 'scrollTop', 'get').mockReturnValue(1000);
    vi.spyOn(scroller, 'clientHeight', 'get').mockReturnValue(900);
    vi.spyOn(scroller, 'scrollHeight', 'get').mockReturnValue(1900);
    const overview = page().querySelector('#draft-overview')!;
    const summary = page().querySelector('#draft-summary')!;
    vi.spyOn(overview, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 200));
    vi.spyOn(summary, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 128, 300, 200));
    notify(
      [{ target: summary, isIntersecting: true }] as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    );
    await fixture.whenStable();
    expect(text(page().querySelector('.outline [aria-current]'))).toBe('Skills');

    top.mockReturnValue(500);
    document.dispatchEvent(new Event('scrollend'));
    await fixture.whenStable();
    expect(text(page().querySelector('.outline [aria-current]'))).toBe('Summary');

    top.mockReturnValue(1000);
    document.dispatchEvent(new Event('scrollend'));
    await fixture.whenStable();
    expect(text(page().querySelector('.outline [aria-current]'))).toBe('Skills');

    top.mockReturnValue(0);
    notify(
      [
        { target: summary, isIntersecting: false },
        { target: overview, isIntersecting: true },
      ] as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    );
    await fixture.whenStable();
    expect(text(page().querySelector('.outline [aria-current]'))).toBe('Overview');
  });

  it('reveals an offscreen current label by scrolling only the outline horizontally', async () => {
    await load(resume());
    const strip = page().querySelector<HTMLElement>('.outline-links')!;
    const link = strip.querySelector<HTMLAnchorElement>('a[href="#draft-skills"]')!;
    vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 44));
    vi.spyOn(link, 'getBoundingClientRect').mockReturnValue(new DOMRect(700, 0, 80, 44));
    strip.scrollBy = vi.fn();
    page().querySelector<HTMLElement>('#draft-skills')!.scrollIntoView = vi.fn();
    link.click();
    await fixture.whenStable();
    expect(strip.scrollBy).toHaveBeenCalledWith({ left: 480, behavior: 'instant' });
    expect(document.activeElement).toBe(page().querySelector('#heading-skills'));
  });

  it('edits a statement, and shows the draft as the server checked it again', async () => {
    const draft = resume();
    await load(draft);
    const wrong = draft.statements[4]!;
    const row = item('Cut processing time by 45%.');
    buttonIn(row, 'Edit')!.click();
    await fixture.whenStable();
    const area = row.querySelector('textarea')!;
    expect(area.value).toBe('Cut processing time by 45%.');
    area.value = 'Cut processing time by about 30%.';
    area.dispatchEvent(new Event('input'));
    buttonIn(row, 'Save')!.click();
    const request = http.expectOne(`/api/drafts/${draftId}/statements/${wrong.id}`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      text: 'Cut processing time by about 30%.',
      included: true,
    });
    const edited = statement({
      ...wrong,
      text: 'Cut processing time by about 30%.',
      modelText: wrong.text,
      edited: true,
      problems: [],
    });
    request.flush({
      ...draft,
      statements: draft.statements.map((s) => (s.id === wrong.id ? edited : s)),
    });
    await fixture.whenStable();

    const fixed = item('Cut processing time by about 30%.');
    expect(fixed.querySelector('textarea')).toBeNull();
    expect(check('Cut processing time by about 30%.')).toContain(
      'In the document In your words: read it against the facts it cites.',
    );
    expect(text()).toContain(
      '5 of those in the document are not your fact word for word; you edited 1 statement.',
    );
    const changes = [...fixed.querySelectorAll('details')].at(-1)!;
    expect(text(changes.querySelector('summary'))).toBe('Your changes to DeepSeek’s text');
    expect([...changes.querySelectorAll('ins')].map((el) => text(el))).toEqual(['about 30']);
    expect([...changes.querySelectorAll('del')].map((el) => text(el))).toEqual(['45']);

    // Back to DeepSeek's text.
    buttonIn(fixed, 'Use DeepSeek’s text')!.click();
    const back = http.expectOne(`/api/drafts/${draftId}/statements/${wrong.id}`);
    expect(back.request.body).toEqual({ text: 'Cut processing time by 45%.', included: true });
    back.flush(draft);
    await fixture.whenStable();
    expect(buttonIn(item('Cut processing time by 45%.'), 'Use DeepSeek’s text')).toBeUndefined();
  });

  it('leaves a statement out and puts it back', async () => {
    const draft = resume();
    await load(draft);
    const kept = draft.statements[3]!;
    buttonIn(item(invoice.body), 'Leave out')!.click();
    const request = http.expectOne(`/api/drafts/${draftId}/statements/${kept.id}`);
    expect(request.request.body).toEqual({ text: invoice.body, included: false });
    const left = statement({ ...kept, included: false });
    request.flush({
      ...draft,
      statements: draft.statements.map((s) => (s.id === kept.id ? left : s)),
    });
    await fixture.whenStable();
    expect(check(invoice.body)).toContain(
      'Left out by you. It passes the checks; put it back to use it.',
    );
    expect(text()).toContain('4 in the document, 2 left out by the checks, 1 left out by you.');
    buttonIn(item(invoice.body), 'Put back')!.click();
    expect(http.expectOne(`/api/drafts/${draftId}/statements/${kept.id}`).request.body).toEqual({
      text: invoice.body,
      included: true,
    });
  });

  it('shows the server’s message when a change fails', async () => {
    const draft = resume();
    await load(draft);
    buttonIn(item(invoice.body), 'Leave out')!.click();
    http
      .expectOne(`/api/drafts/${draftId}/statements/${draft.statements[3]!.id}`)
      .flush({ message: 'There is no such draft.' }, { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    expect(text(item(invoice.body).querySelector('[role=alert]'))).toBe('There is no such draft.');
  });

  it('keeps unsaved wording and exclusion after a failed save, then retries unchanged', async () => {
    const original = statement({ text: invoice.body, included: false });
    const draft = resume({ statements: [original] });
    await load(draft);
    const row = item(invoice.body);
    buttonIn(row, 'Edit')!.click();
    await fixture.whenStable();
    const area = row.querySelector('textarea')!;
    area.value = 'Built the invoice API in Go.';
    area.dispatchEvent(new Event('input'));
    buttonIn(row, 'Save')!.click();
    const url = `/api/drafts/${draftId}/statements/${original.id}`;
    const first = http.expectOne(url);
    const body = { text: area.value, included: false };
    expect(first.request.body).toEqual(body);
    first.flush(
      { message: 'Save unavailable. Try again.' },
      { status: 503, statusText: 'Unavailable' },
    );
    await fixture.whenStable();
    expect(area.value).toBe(body.text);
    expect(check(invoice.body)).toContain('Left out by you.');
    buttonIn(row, 'Save')!.click();
    const retry = http.expectOne(url);
    expect(retry.request.body).toEqual(body);
    retry.flush(
      resume({
        statements: [statement({ ...original, ...body, edited: true, modelText: original.text })],
      }),
    );
    await fixture.whenStable();
    expect(text()).toContain('No statements are included.');
    expect(text()).toContain('DeepSeek’s original text: ' + original.text);
    expect(text()).toContain(
      'Passing deterministic checks does not prove that the meaning is correct.',
    );
  });

  it('does not offer inclusion for failing statements, including user-excluded ones', async () => {
    await load(
      resume({
        statements: [
          statement({ included: false, problems: [{ code: 'uncited', message: 'No evidence.' }] }),
        ],
      }),
    );
    expect(buttonIn(page(), 'Put back')).toBeUndefined();
    expect(buttonIn(page(), 'Leave out')).toBeUndefined();
    expect(text()).toContain('No statements are included.');
  });

  it('shows a cover letter by paragraph, and statements about the job with their quotes', async () => {
    await load(
      resume({
        kind: 'cover_letter',
        statements: [
          statement({
            section: 'letter',
            line: 'sentence',
            about: 'other',
            text: 'I am applying for the Payments Engineer role.',
            facts: [],
          }),
          statement({
            section: 'letter',
            line: 'sentence',
            block: 1,
            about: 'job',
            text: 'You move money for 40,000 merchants.',
            quote: 'You will build the APIs that move money for 40,000 merchants.',
            facts: [],
          }),
        ],
      }),
    );
    expect(text(page().querySelector('h1'))).toBe('Cover letter draft');
    expect(headings()).toEqual(['Letter', 'Paragraph 1', 'Paragraph 2']);
    expect(text()).toContain('A connecting sentence: it states nothing to check.');
    const job = text(page().querySelectorAll('app-statement-check')[1]!);
    expect(job).toContain('About the job, checked against its quote.');
    expect(job).toContain(
      'The job text: “You will build the APIs that move money for 40,000 merchants.”',
    );
  });

  it('says when a draft is out of date or a fact it cites changed', async () => {
    const changed = fact(role.body, false);
    await load(
      resume({
        outdated: ['The facts that may be used in drafts have changed since.'],
        statements: [
          statement({
            section: 'headline',
            line: 'sentence',
            text: 'Backend developer',
            facts: [changed],
            problems: [
              {
                code: 'fact_changed',
                message: 'A fact it cites has changed, or may no longer appear in documents.',
              },
            ],
          }),
        ],
      }),
    );
    expect(text(page().querySelector('.notice'))).toBe(
      'The facts that may be used in drafts have changed since. You can write it again on the job page.',
    );
    expect(text()).toContain('changed since or no longer allowed in documents');
  });

  it('says when the draft cannot be loaded', async () => {
    http
      .expectOne(`/api/drafts/${draftId}`)
      .flush({ message: 'There is no such draft.' }, { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    expect(text(page().querySelector('[role=alert]'))).toBe(
      'The draft could not be loaded. There is no such draft.',
    );
  });
});
