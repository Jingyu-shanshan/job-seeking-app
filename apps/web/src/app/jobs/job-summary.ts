import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  Evidence,
  JobDetail,
  Outcome,
  Requirement,
  Snapshot,
  SummaryFieldKey,
} from '@jsa/shared';
import { errorMessage } from '../sources/sources-api';
import { JobsApi, usd } from './jobs-api';
import { RequirementForm } from './requirement-form';

const fieldLabels: Record<SummaryFieldKey, string> = {
  location: 'Location',
  workplace: 'Remote, hybrid or on-site',
  employmentType: 'Employment type',
  languages: 'Working languages',
  seniority: 'Seniority',
  salary: 'Salary',
  visaSponsorship: 'Visa sponsorship or work permit',
};

const kindLabels: Record<Requirement['kind'], string> = {
  must: 'Must have',
  nice: 'Nice to have',
};

export const outcomeLabels: Record<Outcome, string> = {
  met: 'Met',
  unmet: 'Not met',
  unknown: 'Unknown',
};

const evidenceLabels: Record<Outcome, string> = {
  met: 'Met by your facts',
  unmet: 'Not met by your facts',
  unknown: 'Not shown by your facts',
};

@Component({
  selector: 'app-job-summary',
  imports: [DatePipe, RequirementForm, RouterLink],
  template: `
    @let s = snapshot();
    @if (s.summary) {
      <h3>Responsibilities</h3>
      @if (responsibilities().length) {
        <ul>
          @for (item of responsibilities(); track $index) {
            <li>
              {{ item.text }}
              <span class="quote"> “{{ item.quote }}”</span>
            </li>
          }
        </ul>
      } @else {
        <p>None found in the job text.</p>
      }
    }

    @for (group of groups(); track group.heading) {
      <h3>{{ group.heading }}</h3>
      @if (group.note) {
        <p>{{ group.note }}</p>
      }
      @if (group.items.length) {
        <ul>
          @for (r of group.items; track r.id) {
            <li>
              @if (editing() === r.id) {
                <app-requirement-form
                  [snapshotId]="s.id"
                  [replaces]="r"
                  [busy]="pageBusy()"
                  (saved)="saved($event)"
                  (cancelled)="editing.set(null)"
                />
              } @else {
                @if (group.showKind) {
                  <span class="tag">{{ kindLabel(r) }}</span>
                }
                {{ r.text }}
                @if (r.origin === 'user') {
                  <span class="tag">added by you</span>
                }
                @if (r.quote) {
                  <span class="quote"> “{{ r.quote }}”</span>
                }
                @let e = r.evidence;
                @let outdated = e && changedSince(e);
                @if (e) {
                  <div class="evidence">
                    <span class="tag" [class.todo]="outdated || e.outcome === 'unknown'">
                      {{ evidenceLabels[outdated ? 'unknown' : e.outcome] }}
                    </span>
                    @if (outdated) {
                      <span class="tag todo"
                        >earlier evidence; this match needs updating and counts as unknown</span
                      >
                    }
                    {{ e.note }}
                    @if (e.facts.length) {
                      <ul>
                        @for (f of e.facts; track f.versionId) {
                          <li>
                            {{ f.body }}
                            <span class="hint">
                              (fact version {{ f.version }}{{ f.current ? '' : ', not current' }})
                            </span>
                          </li>
                        }
                      </ul>
                    }
                  </div>
                }
                @if (r.quoteVerified && (!e || outdated || e.outcome === 'unknown')) {
                  <p class="hint">
                    @if (!e) {
                      Match with your facts to look for related experience.
                    } @else if (hasCurrentEvidence(e)) {
                      Transferable experience appears in the current facts above.
                    } @else {
                      No current related facts are cited.
                    }
                    <a routerLink="/facts" [attr.aria-label]="'Add evidence in Facts for ' + r.text"
                      >Add evidence in Facts</a
                    >.
                  </p>
                }
                <span class="actions">
                  @if (r.quoteVerified) {
                    <button
                      type="button"
                      [attr.aria-label]="'Show in the job text: ' + r.text"
                      (click)="showQuote.emit(r.quote)"
                    >
                      Show in the job text
                    </button>
                  }
                  <button
                    type="button"
                    [disabled]="busy()"
                    [attr.aria-label]="'Correct ' + r.text"
                    (click)="editing.set(r.id)"
                  >
                    Correct
                  </button>
                  <button
                    type="button"
                    [disabled]="busy()"
                    [attr.aria-label]="'Remove ' + r.text"
                    (click)="remove(r)"
                  >
                    Remove
                  </button>
                </span>
              }
            </li>
          }
        </ul>
      } @else if (s.summary) {
        <p>None found in the job text.</p>
      } @else {
        <p>No requirements recorded.</p>
      }
    }

    @if (editing() === 'new') {
      <app-requirement-form
        [snapshotId]="s.id"
        (saved)="saved($event)"
        (cancelled)="editing.set(null)"
        [busy]="pageBusy()"
      />
    } @else {
      <button type="button" [disabled]="busy()" (click)="editing.set('new')">
        Add a requirement
      </button>
    }

    @if (s.summary; as summary) {
      <h3>Details</h3>
      <dl>
        @for (field of fields(); track field.key) {
          <dt>{{ field.label }}</dt>
          <dd>
            @if (!field.value) {
              Not stated in the job text.
            } @else if (field.value.quoteVerified) {
              {{ field.value.value }}
              <span class="quote"> “{{ field.value.quote }}”</span>
            } @else {
              Unknown: the quote given for “{{ field.value.value }}” is not in the job text.
            }
          </dd>
        }
      </dl>

      @if (unverifiedResponsibilities().length) {
        <h3>Responsibilities to confirm</h3>
        <p>Their quotes are not in the job text, so they are not part of the summary.</p>
        <ul>
          @for (item of unverifiedResponsibilities(); track $index) {
            <li>
              {{ item.text }}
              <span class="quote"> “{{ item.quote }}”</span>
            </li>
          }
        </ul>
      }
      <p class="hint">
        Summarised by {{ summary.model }} on {{ summary.createdAt | date: 'd MMM y' }}, about
        {{ usd(summary.costUsd) }}.
      </p>
    }

    @if (failure()) {
      <p class="error" role="alert">{{ failure() }}</p>
    }
  `,
  styles: `
    ul {
      padding-left: 1.25rem;
    }
    li {
      margin-bottom: 0.5rem;
    }
    .quote {
      display: block;
      font-size: 14px;
      font-style: italic;
    }
    .evidence {
      margin: 0.25rem 0;
      padding-left: 0.5rem;
      border-left: 1px solid var(--line);
    }
    .evidence ul {
      margin: 0.25rem 0;
    }
    .evidence .tag {
      margin-right: 0.25rem;
    }
    .actions button {
      margin-right: 0.5rem;
    }
    dl {
      display: grid;
      grid-template-columns: minmax(0, max-content) minmax(0, 1fr);
      gap: 0.5rem 1rem;
    }
    dt {
      font-weight: 600;
    }
    dd {
      margin: 0;
    }
    @media (max-width: 40rem) {
      dl {
        grid-template-columns: 1fr;
      }
      dd {
        margin-bottom: 0.5rem;
      }
    }
  `,
})
export class JobSummaryView {
  private readonly api = inject(JobsApi);

  readonly snapshot = input.required<Snapshot>();
  readonly pageBusy = input(false);
  readonly changed = output<JobDetail>();
  /** A quote of the job text the user wants to see in place. */
  readonly showQuote = output<string>();

  protected readonly evidenceLabels = evidenceLabels;

  protected readonly editing = signal<string | null>(null);
  private readonly saving = signal(false);
  protected readonly busy = computed(() => this.pageBusy() || this.saving());
  protected readonly failure = signal('');

  protected readonly summary = computed(() => this.snapshot().summary);
  protected readonly usd = usd;

  protected readonly responsibilities = computed(
    () => this.summary()?.responsibilities.filter((item) => item.quoteVerified) ?? [],
  );
  protected readonly unverifiedResponsibilities = computed(
    () => this.summary()?.responsibilities.filter((item) => !item.quoteVerified) ?? [],
  );

  protected readonly groups = computed(() => {
    const requirements = this.snapshot().requirements;
    const verified = (kind: Requirement['kind']) =>
      requirements.filter((r) => r.quoteVerified && r.kind === kind);
    const unverified = requirements.filter((r) => !r.quoteVerified);
    return [
      { heading: 'Must have', note: '', items: verified('must'), showKind: false },
      { heading: 'Nice to have', note: '', items: verified('nice'), showKind: false },
      ...(unverified.length
        ? [
            {
              heading: 'Requirements to confirm',
              note: 'Their quotes are not in the job text, so they are not counted as what the job asks. Correct the quote or remove them.',
              items: unverified,
              showKind: true,
            },
          ]
        : []),
    ];
  });

  protected readonly fields = computed(() =>
    (Object.keys(fieldLabels) as SummaryFieldKey[]).map((key) => ({
      key,
      label: fieldLabels[key],
      value: this.summary()?.fields[key],
    })),
  );

  /** A met or unmet outcome no longer counts once a fact it cites is not current. */
  protected changedSince(evidence: Evidence) {
    return !!this.snapshot().match?.outdated.length || evidence.facts.some((f) => !f.current);
  }

  protected hasCurrentEvidence(evidence: Evidence) {
    return evidence.facts.some((fact) => fact.current);
  }

  protected kindLabel(requirement: Requirement) {
    return kindLabels[requirement.kind];
  }

  protected saved(detail: JobDetail) {
    this.editing.set(null);
    this.failure.set('');
    this.changed.emit(detail);
  }

  protected async remove(requirement: Requirement) {
    this.saving.set(true);
    this.failure.set('');
    try {
      this.changed.emit(await this.api.removeRequirement(requirement.id));
    } catch (error) {
      this.failure.set(errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
