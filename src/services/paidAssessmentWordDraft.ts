import {assertWorkspacePresentation,type WorkspacePresentationLayout} from '../domain/paidAssessmentWorkspacePresentation';
import {assertCustomerDisclosure,type CustomerDisclosureProjection} from '../domain/paidAssessmentCustomerDisclosure';
import {
  buildScenarioPlanDisplay,
  type ScenarioPlanDisplay,
} from './paidAssessmentScenarioPlanDisplay';

import {
  buildInvestmentDisplay,
  type InvestmentDisplay,
} from './paidAssessmentInvestmentDisplay';

import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  PageBreak,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  TableLayoutType,
} from 'docx';
import {
  buildPaidAssessmentDeliverableProjection,
  type DeliverableProjectionInput,
  type DeliverableProjection,
  type DeliverableReadiness,
  type DeliverableStatement,
  type DeliverableStatementKind,
} from '../domain/paidAssessmentDeliverableProjection';

export interface PaidAssessmentWordDraft {
  reportId: string;
  filename: string;
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  bytes: Buffer;
  readiness: DeliverableReadiness;
  reviewReasons: string[];
  sectionCount: number;
  status: 'INTERNAL_REVIEW_DRAFT';
}

const MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const INTERNAL_STATUS = '内部確認用・未承認';
const JP_FONT='Noto Sans CJK JP';
const JP_RUN={font:{ascii:JP_FONT,hAnsi:JP_FONT,eastAsia:JP_FONT,cs:JP_FONT},language:{value:'ja-JP',eastAsia:'ja-JP'}};
const MAX_SECTIONS = 200;
const MAX_STATEMENT_OCCURRENCES = 3000;
const MAX_TEXT_CHARACTERS = 1_000_000;

const kindLabels: Record<DeliverableStatementKind, string> = {
  FUTURE: '実現したい会社の姿',
  VERIFIED_FACT_REFERENCE: '確認済み事実への参照（要照合）',
  CUSTOMER_STATEMENT: 'お客様のご発言',
  UNKNOWN: 'まだ確認できていないこと',
  OBSERVATION: '観察事項',
  RISK_IMPACT: 'リスク・経営への影響',
  HYPOTHESIS: '原因仮説',
  PROPOSAL: '改善案',
  DECISION_CANDIDATE: '経営判断の候補（未承認）',
  EXPECTED_CHANGE: '期待する変化（未検証）',
};

const readinessLabels: Record<DeliverableReadiness, string> = {
  REVIEWABLE_DRAFT: '下書き確認可能',
  NEEDS_CONFIRMATION: '追加確認が必要',
  BLOCKED_BY_EVIDENCE: '根拠の確認が必要',
};

function filenameFor(reportId: string): string {
  const sanitized = reportId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48);
  return sanitized.length === 0
    ? 'assessment-report.draft.docx'
    : `assessment-${sanitized}.draft.docx`;
}

function textRuns(text: string, options: { bold?: boolean; color?: string } = {}): TextRun[] {
  const lines = text.split(/\r?\n/);
  return lines.map((line, index) => new TextRun({
    text: line,
    break: index === 0 ? undefined : 1,
    bold: options.bold,
    color: options.color,
  }));
}

function bodyParagraph(text: string): Paragraph {
  return new Paragraph({
    children: textRuns(text),
    spacing: { after: 160, line: 360 },
  });
}

function sourceText(statement: DeliverableStatement): string[] {
  if (statement.sourceRefs.length === 0) {
    return statement.kind === 'UNKNOWN'
      ? ['未確認事項（現時点では根拠未取得）']
      : ['根拠参照：未提示'];
  }
  return statement.sourceRefs.map(source => (
    `根拠参照：${source.kind} / ${source.id} / version ${source.version}`
  ));
}

function statementParagraphs(statement: DeliverableStatement): Paragraph[] {
  const paragraphs: Paragraph[] = [
    new Paragraph({
      children: [new TextRun({ text: kindLabels[statement.kind], bold: true })],
      spacing: { before: 180, after: 80 },
      keepNext: true,
    }),
    bodyParagraph(statement.text),
    ...sourceText(statement).map(text => new Paragraph({
      children: [new TextRun({ text, size: 19, color: '404040' })],
      spacing: { after: 60 },
    })),
  ];
  if (statement.relatedRefs.length > 0) {
    paragraphs.push(new Paragraph({
      children: [new TextRun({
        text: `内部追跡：${statement.relatedRefs.map(ref => `${ref.kind}:${ref.id}`).join('、')}`,
        size: 18,
        color: '666666',
      })],
      spacing: { after: 120 },
    }));
  }
  return paragraphs;
}

function textCharacterCount(input: DeliverableProjectionInput): number {
  const statementsById = new Map(input.statements.map(s => [s.id, s] as const));
  let total = input.reportId.length + input.customerLabel.length + input.purpose.length;

  for (const section of input.sections) {
    total += section.title.length + section.narrative.length;
    for (const id of section.statementIds) {
      const statement = statementsById.get(id)!; // resolved by D1 first
      total += kindLabels[statement.kind].length + statement.text.length;
      for (const line of sourceText(statement)) total += line.length;
      if (statement.relatedRefs.length > 0) {
        total += '内部追跡：'.length
          + statement.relatedRefs.map(ref => `${ref.kind}:${ref.id}`).join('、').length;
      }
    }
  }

  // Every statement is shown once in D2's Evidence Index even if
  // it does not occur in any section; do NOT charge an unrendered body.
  for (const statement of input.statements) {
    total += statement.id.length + kindLabels[statement.kind].length;
    for (const line of sourceText(statement)) total += line.length;
  }
  return total;
}

function enforceRenderSize(input: DeliverableProjectionInput): void {
  if (input.sections.length > MAX_SECTIONS) {
    throw new TypeError(`sections must not exceed ${MAX_SECTIONS}`);
  }
  const occurrences = input.sections.reduce((sum, section) => sum + section.statementIds.length, 0);
  if (occurrences > MAX_STATEMENT_OCCURRENCES) {
    throw new TypeError(`rendered statement occurrences must not exceed ${MAX_STATEMENT_OCCURRENCES}`);
  }
  if (textCharacterCount(input) > MAX_TEXT_CHARACTERS) {
    throw new TypeError(`rendered text characters must not exceed ${MAX_TEXT_CHARACTERS}`);
  }
}


type FutureComparison = NonNullable<
  DeliverableProjection['futureComparison']
>;

type WordBlock = Paragraph | Table;

const FIT_SYMBOLS = {
  HIGH: '◎',
  SUFFICIENT: '○',
  PARTIAL: '△',
  DIFFICULT: '×',
  NEEDS_CONFIRMATION: '要確認',
} as const;

const FIT_COLORS = {
  HIGH: '16836A',
  SUFFICIENT: '2875B5',
  PARTIAL: '946B20',
  DIFFICULT: 'B45353',
  NEEDS_CONFIRMATION: '666666',
} as const;

const SCENARIOS_PER_TABLE = 3;
const COMPARISON_TABLE_WIDTH = 9638;
const MAX_COMPARISON_CELLS = 3000;

function comparisonBlocks(
  comparison: FutureComparison,
  investment?: InvestmentDisplay,
  plans?: ScenarioPlanDisplay,
): {
  body: WordBlock[];
  evidence: Paragraph[];
  characters: number;
} {
  const body: WordBlock[] = [];
  const evidence: Paragraph[] = [];

  let characters = 0;

  function record(text: string): string {
    characters += text.length;
    return text;
  }

  function bounded(
    text: string,
    limit: number,
    field: string,
  ): string {
    if (text.length > limit) {
      throw new TypeError(
        `${field} must not exceed ${limit} characters`,
      );
    }
    return record(text);
  }

  function heading(
    text: string,
    newPage = false,
  ): Paragraph {
    return new Paragraph({
      text: record(text),
      heading: HeadingLevel.HEADING_1,
      ...(newPage ? { pageBreakBefore: true } : {}),
      keepNext: true,
      spacing: { before: 320, after: 180 },
    });
  }

  function paragraph(text: string): Paragraph {
    return bodyParagraph(record(text));
  }

  function accent(
    text: string,
    size = 30,
    color = '31566F',
  ): Paragraph {
    return new Paragraph({
      children: record(text).split(/\r?\n/).map(
        (line, index) => new TextRun({
          text: line,
          break: index === 0 ? undefined : 1,
          size,
          bold: true,
          color,
        }),
      ),
      spacing: { before: 100, after: 180 },
      keepNext: true,
    });
  }

  function cell(
    width: number,
    paragraphs: Paragraph[],
    header = false,
  ): TableCell {
    return new TableCell({
      width: { size: width, type: WidthType.DXA },
      margins: {
        top: 100,
        bottom: 100,
        left: 120,
        right: 120,
      },
      ...(header ? {
        shading: { fill: 'E8EFF5' },
      } : {}),
      children: paragraphs,
    });
  }

  function cellText(
    text: string,
    bold = false,
  ): Paragraph {
    return new Paragraph({
      children: textRuns(text, { bold }),
      spacing: { after: 60, line: 260 },
    });
  }

  if (
    comparison.rows.length *
    comparison.scenarios.length >
    MAX_COMPARISON_CELLS
  ) {
    throw new TypeError(
      'comparison cells must not exceed 3000',
    );
  }

  const futureGroups =
    new Map<string, FutureComparison['rows']>();

  for (const row of comparison.rows) {
    const group = futureGroups.get(row.future.id) ?? [];
    group.push(row);
    futureGroups.set(row.future.id, group);
  }

  if (futureGroups.size === 0) {
    body.push(
      heading('目指す未来への適合度比較', true),
      paragraph('比較内容の準備が必要です。'),
    );
  }

  for (const futureRows of futureGroups.values()) {
    const future = futureRows[0]!.future;

    body.push(
      heading('目指す未来への適合度比較', true),
      paragraph('目指す未来の姿'),
      accent(future.text, 32),
    );

    if (comparison.scenarios.length === 0) {
      body.push(
        paragraph('比較内容の準備が必要です。'),
      );
    }

    for (
      let start = 0;
      start < comparison.scenarios.length;
      start += SCENARIOS_PER_TABLE
    ) {

      const scenarios = comparison.scenarios.slice(
        start,
        start + SCENARIOS_PER_TABLE,
      );

      const criterionWidth = 2800;
      const available =
        COMPARISON_TABLE_WIDTH - criterionWidth;

      const widths = scenarios.map((_, i) =>
        i === scenarios.length - 1
          ? available -
            Math.floor(available / scenarios.length) * i
          : Math.floor(available / scenarios.length),
      );

      const header = new TableRow({
        tableHeader: true,
        children: [
          cell(
            criterionWidth,
            [cellText(record('未来の実現条件'), true)],
            true,
          ),
          ...scenarios.map((scenario, i) => {
            const paragraphs = [
              cellText(
                bounded(
                  scenario.title,
                  100,
                  'scenario title',
                ),
                true,
              ),
            ];

            if (scenario.state !== 'REVIEWABLE') {
              paragraphs.push(cellText(record(
                scenario.state === 'BLOCKED_BY_OPTION_EVIDENCE'
                  ? '実現条件の確認が必要'
                  : '追加確認が必要',
              )));
            }

            return cell(widths[i]!, paragraphs, true);
          }),
        ],
      });

      const rows = futureRows.map(row => {
        const first = cell(
          criterionWidth,
          [
            cellText(
              bounded(
                row.criterion.title,
                100,
                'criterion title',
              ),
              true,
            ),
            cellText(
              bounded(
                row.criterion.rationale,
                240,
                'criterion rationale',
              ),
            ),
          ],
        );

        const cells = scenarios.map((_, i) => {
          const evaluation =
            row.cells[start + i]!.evaluation;

          if (evaluation === null) {
            return cell(widths[i]!, [
              cellText(record('未評価')),
            ]);
          }

          return cell(widths[i]!, [
            new Paragraph({
              children: [
                new TextRun({
                  text: record(
                    FIT_SYMBOLS[evaluation.rating],
                  ),
                  color: FIT_COLORS[evaluation.rating],
                  bold: true,
                  size: 44,
                }),
              ],
              alignment: AlignmentType.CENTER,
              spacing: { after: 100 },
            }),
            cellText(
              bounded(
                evaluation.rationale,
                240,
                'evaluation rationale',
              ),
            ),
          ]);
        });

        return new TableRow({
          cantSplit: true,
          children: [first, ...cells],
        });
      });

      body.push(new Table({
        width: {
          size: COMPARISON_TABLE_WIDTH,
          type: WidthType.DXA,
        },
        layout: TableLayoutType.FIXED,
        columnWidths: [criterionWidth, ...widths],
        rows: [header, ...rows],
      }));

      body.push(paragraph(
        '◎ 大きく貢献　○ 一定の貢献　' +
        '△ 部分的な貢献　× 実現が難しい　' +
        '要確認：追加確認が必要',
      ));
    }
  }


  if (investment !== undefined) {
    body.push(
      heading('投資・実現条件の比較', true),
      paragraph(
        `比較範囲：${bounded(investment.scope, 240, 'investment scope')}（${investment.taxLabel}）`,
      ),
      paragraph(investment.caveat),
    );

    if (investment.columns.length === 0) {
      body.push(paragraph('比較内容の準備が必要です。'));
    }

    for (const group of investment.groups) {
      if (investment.columns.length === 0) break;

      body.push(heading(group.title));

      for (
        let start = 0;
        start < investment.columns.length;
        start += SCENARIOS_PER_TABLE
      ) {
        const columns = investment.columns.slice(
          start,
          start + SCENARIOS_PER_TABLE,
        );

        const labelWidth = 2800;
        const available = COMPARISON_TABLE_WIDTH - labelWidth;

        const widths = columns.map((_, i) =>
          i === columns.length - 1
            ? available -
              Math.floor(available / columns.length) * i
            : Math.floor(available / columns.length),
        );

        const header = new TableRow({
          tableHeader: true,
          children: [
            cell(
              labelWidth,
              [cellText(record('比較項目'), true)],
              true,
            ),
            ...columns.map((column, i) => {
              const paragraphs = [
                cellText(
                  bounded(column.title, 100, 'investment title'),
                  true,
                ),
              ];

              if (column.status !== null) {
                paragraphs.push(cellText(record(column.status)));
              }

              return cell(widths[i]!, paragraphs, true);
            }),
          ],
        });

        const rows = group.rows.map(row =>
          new TableRow({
            cantSplit: true,
            children: [
              cell(labelWidth, [
                cellText(record(row.label), true),
              ]),
              ...columns.map((_, i) =>
                cell(widths[i]!, [
                  cellText(
                    bounded(
                      row.values[start + i]!,
                      240,
                      'investment cell',
                    ),
                  ),
                ]),
              ),
            ],
          }),
        );

        body.push(new Table({
          width: {
            size: COMPARISON_TABLE_WIDTH,
            type: WidthType.DXA,
          },
          layout: TableLayoutType.FIXED,
          columnWidths: [labelWidth, ...widths],
          rows: [header, ...rows],
        }));
      }
    }

    evidence.push(heading('投資比較の参照情報・社内確認用'));

    for (const column of investment.columns) {
      evidence.push(paragraph(column.title));

      if (column.source === null) {
        evidence.push(paragraph('根拠参照：未提示'));
      } else {
        const source = column.source;

        evidence.push(paragraph(
          `${source.kind} / ${source.id} / version ${source.version}`,
        ));
      }
    }
  }


  if (plans !== undefined) {
    body.push(
      heading('シナリオ別複数年改善計画', true),
      paragraph(
        `比較範囲：${bounded(plans.scope, 240, 'plan scope')}（${plans.taxLabel}）`,
      ),
      paragraph('以下は経営判断前の検討案です。期待する変化は実績を示すものではありません。'),
    );

    if (plans.columns.length === 0) {
      body.push(paragraph('比較内容の準備が必要です。'));
    }

    evidence.push(
      heading('複数年改善計画の参照情報・社内確認用'),
    );

    for (const [index, column] of plans.columns.entries()) {
      body.push(
        heading(
          bounded(column.title, 100, 'plan scenario title'),
          index > 0,
        ),
      );

      if (column.status !== null) {
        body.push(paragraph(column.status));
      }

      if (column.plan === null) {
        body.push(paragraph('未入力（改善計画）'));
        continue;
      }

      const plan = column.plan;

      body.push(accent(plan.summary, 28));

      if (plan.uncoveredOptionIds.length > 0) {
        body.push(paragraph('改善計画に未反映の改善案があります。'));
      }

      evidence.push(paragraph(column.title));

      for (const id of plan.uncoveredOptionIds) {
        evidence.push(paragraph(`未反映の改善案：${id}`));
      }

      if (plan.investmentEvidence !== null) {
        const source = plan.investmentEvidence;

        evidence.push(paragraph(
          `${source.kind} / ${source.id} / version ${source.version}`,
        ));
      }

      for (const year of plan.years) {
        body.push(
          new Paragraph({
            text: bounded(year.heading, 120, 'plan year heading'),
            heading: HeadingLevel.HEADING_2,
            keepNext: true,
            spacing: { before: 240, after: 120 },
          }),
        );

        const fields: Array<[string, readonly string[]]> = [
          ['目的', [year.purpose]],
          ['主な取り組み', year.activities],
          ['期待する変化', [year.expectedChange]],
          ['効果の確認方法', [year.verificationApproach]],
          ['実現条件', year.prerequisites],
          ['リスク', year.risks],
          ['計画を見直す条件', [year.reassessmentTrigger]],
          ['未確認事項', year.openQuestions],
          ['年度別投資額', [year.annualAmount, year.costLabel]],
          ['算定条件', year.costBasis === null
            ? []
            : [year.costBasis]],
        ];

        const detailLabelWidth = 2400;
        const detailValueWidth =
          COMPARISON_TABLE_WIDTH - detailLabelWidth;

        function detailCell(
          width: number,
          value: string,
          label = false,
          header = false,
          highlight = false,
        ): TableCell {
          return new TableCell({
            width: { size: width, type: WidthType.DXA },
            margins: {
              top: 50, bottom: 50,
              left: 100, right: 100,
            },
            ...(header
              ? { shading: { fill: '31566F' } }
              : label
                ? { shading: { fill: 'F0F4F7' } }
                : {}),
            children: [
              new Paragraph({
                children: textRuns(value, {
                  bold: label || header || highlight,
                  color: header
                    ? 'FFFFFF'
                    : highlight
                      ? '16836A'
                      : label
                        ? '31566F'
                        : '333333',
                }),
                spacing: { after: 0, line: 240 },
              }),
            ],
          });
        }

        const detailRows: TableRow[] = [
          new TableRow({
            tableHeader: true,
            cantSplit: true,
            children: [
              detailCell(
                detailLabelWidth,
                record('年度別改善計画'),
                true,
                true,
              ),
              detailCell(
                detailValueWidth,
                record(year.heading),
                false,
                true,
              ),
            ],
          }),
        ];

        for (const [label, values] of fields) {
          const shown = values.length === 0
            ? ['記載なし']
            : values;

          // One value per row prevents large lists from
          // becoming a single unbreakable table row.
          for (const [index, value] of shown.entries()) {
            detailRows.push(new TableRow({
              cantSplit: true,
              children: [
                detailCell(
                  detailLabelWidth,
                  index === 0 ? record(label) : '',
                  true,
                ),
                detailCell(
                  detailValueWidth,
                  bounded(value, 240, 'scenario plan detail'),
                  false,
                  false,
                  label === '期待する変化' ||
                    label === '年度別投資額',
                ),
              ],
            }));
          }
        }

        body.push(new Table({
          width: {
            size: COMPARISON_TABLE_WIDTH,
            type: WidthType.DXA,
          },
          layout: TableLayoutType.FIXED,
          columnWidths: [
            detailLabelWidth,
            detailValueWidth,
          ],
          rows: detailRows,
        }));

        evidence.push(paragraph(
          `${column.scenarioId} / ${year.year}年目`,
        ));

        for (const id of year.optionIds) {
          evidence.push(paragraph(`ACT：${id}`));
        }
      }
    }
  }

  const recommendation = comparison.recommendation;

  if (recommendation !== null) {
    const scenario = comparison.scenarios.find(
      s => s.id === recommendation.scenarioId,
    )!;

    body.push(
      heading('atLIBからのご提案（検討案）', true),
      accent(scenario.title, 34),
      paragraph(recommendation.rationale),
    );

    if (scenario.state !== 'REVIEWABLE') {
      body.push(paragraph(
        '実現に向けて追加確認が必要です。',
      ));
    }

    if (recommendation.conditions.length > 0) {
      body.push(paragraph('実現条件'));

      for (const condition of recommendation.conditions) {
        body.push(paragraph(condition));
      }
    }

    if (recommendation.alternativeConditions.length > 0) {
      body.push(paragraph(
        '他の改善プランも検討する条件',
      ));

      for (const condition of recommendation.alternativeConditions) {
        body.push(paragraph(condition));
      }
    }
  }

  evidence.push(
    heading('比較評価の根拠・社内確認用'),
  );

  for (const row of comparison.rows) {
    for (const cell of row.cells) {
      if (cell.evaluation === null) continue;

      evidence.push(paragraph(
        `${row.criterion.id} / ${cell.scenarioId}`,
      ));

      for (const source of cell.evaluation.sourceRefs) {
        evidence.push(paragraph(
          `${source.kind} / ${source.id} / version ${source.version}`,
        ));
      }
    }
  }

  return { body, evidence, characters };
}


// Workspace-specific presentation only. The existing D1 projection, readiness,
// general renderer contract and evidence-backed comparison remain unchanged.
function workspaceWordBlocks(layout:WorkspacePresentationLayout,customer?:CustomerDisclosureProjection):WordBlock[]{
  const heading=(text:string)=>new Paragraph({text,heading:HeadingLevel.HEADING_1,keepNext:true,spacing:{before:240,after:140}});
  const sub=(text:string)=>new Paragraph({text,heading:HeadingLevel.HEADING_2,keepNext:true,spacing:{before:200,after:100}});
  const paragraph=(text:string)=>new Paragraph({children:textRuns(text),spacing:{after:120,line:300}});
  function table(headers:string[],rows:string[][],widths:number[]){
    const row=(values:string[],header=false)=>new TableRow({
      ...(header?{tableHeader:true}:{}),
      cantSplit:values.every(v=>v.length<=240),
      children:values.map((value,i)=>new TableCell({width:{size:widths[i]!,type:WidthType.DXA},
        ...(header?{shading:{fill:'E8EFF5'}}:{}),margins:{top:80,bottom:80,left:100,right:100},
        children:[new Paragraph({children:textRuns(value,{bold:header}),spacing:{after:60,line:280}})]}))
    });
    return new Table({width:{size:widths.reduce((a,b)=>a+b,0),type:WidthType.DXA},layout:TableLayoutType.FIXED,columnWidths:widths,rows:[row(headers,true),...rows.map(values=>row(values))]});
  }
  return workspaceReportBlocks<WordBlock>(layout,customer,{heading,sub,paragraph,table});
}

// Same ordered, reviewed report content for Word and direct HTML/PDF.
type WorkspaceReportWriter<T>={
  heading(text:string):T;sub(text:string):T;paragraph(text:string):T;
  table(headers:string[],rows:string[][],widths:number[]):T;
};
function workspaceReportBlocks<T>(layout:WorkspacePresentationLayout,customer:CustomerDisclosureProjection|undefined,writer:WorkspaceReportWriter<T>):T[]{
  const blocks:T[]=[];const {heading,sub,paragraph,table}=writer;
  const review=layout.reviewed;
  if(review)blocks.push(heading('エグゼクティブサマリー'),paragraph(review.summary),sub('事業背景・確認状況'),...review.context.map(paragraph));
  blocks.push(heading('1. 目指す未来'),paragraph(layout.goal),
    paragraph(review?'経営上の意向と審査に基づく改善検討案です。期待効果は未検証、顧客判断は未承認です。':'無料診断から引き継いだ経営上の意向です。以下の改善案・期待効果・投資額は未審査であり、正式な顧客提出には根拠確認と承認が必要です。'));
  if(review){
    blocks.push(sub('現状・GAP・原因仮説'));
    for(const area of ['技術','運用','管理']){
      const rows=review.analysis.filter(a=>a.area===area);
      if(rows.length)blocks.push(sub(area),table(['確認対象・現状','経営課題・GAP','原因仮説'],rows.map(a=>[a.label+'\n'+a.current+(customer?'\n参照：'+(customer.analysisLabels[review.analysis.indexOf(a)]??[]).join('、'):''),a.gap,a.causes.join('\n')||'仮説未設定']),[3200,3200,3200]));
    }
  }
  blocks.push(heading('2. 改善提案'));
  if(!layout.options.length)blocks.push(paragraph('改善案は未作成です。'));
  else{
    blocks.push(table(['改善案','着手時期','初期費用','月額費用','税区分'],layout.options.map(o=>[o.id+' '+o.title,o.timing,o.initial,o.monthly,o.tax]),[3500,1700,1600,1600,1200]));
    if(layout.common.length){
      blocks.push(sub('共通の実現条件'),table(['条件','適用対象'],layout.common.map(c=>[c.condition,c.appliesTo.join('\n')]),[5300,4300]));
    }
    for(const o of layout.options){
      blocks.push(sub(o.id+'｜'+o.title),
        table(['項目','内容'],[['改善方針',o.area],['提案',o.description],['採用理由',o.why],['期待する変化（未検証）',o.expected],['効果確認',o.verification],['実現条件',o.conditions],['リスク',o.risks]],[2200,7400]));
    }
  }
  blocks.push(heading('3. シナリオ比較・投資予算'),paragraph((review?'審査に基づく参考見積（正式見積・顧客承認ではない）。対象：'+review.scope+'。':'内部試算・根拠未審査。')+'初期費用は着手年度に計上し、ランニング費用は入力した発生月数から算定。税区分が異なる案を同条件として比較しません。'));
  if(!layout.scenarios.length)blocks.push(paragraph('シナリオ未作成。'));
  else{
    blocks.push(table(['シナリオ・税区分','1年目','2年目','3年目','3年間合計'],layout.scenarios.map(s=>[s.id+' '+s.title+'\n'+s.tax,...s.years.map(y=>y.annual),s.total]),[3200,1500,1500,1500,1900]));
    const all=new Map<string,string>();
    for(const s of layout.scenarios)for(const id of s.options)all.set(id,id);
    const commonOptions=[...all.keys()].filter(id=>layout.scenarios.every(s=>s.options.includes(id)));
    if(commonOptions.length)blocks.push(sub('全シナリオ共通の改善案'),paragraph(commonOptions.join('、')));
    blocks.push(table(['シナリオ','個別の採用案・判断条件'],layout.scenarios.map(s=>[s.id+' '+s.title,
      ['固有の採用案：'+(s.options.filter(o=>!commonOptions.includes(o)).join('、')||'なし'),
        '経営方針：'+s.priority,'採用理由：'+s.rationale,'期待する変化：'+s.direction,'制約：'+s.tradeoffs,
        '算定上の確認：'+(s.budgetIssues.join('、')||(review?'参考見積・正式見積は別途':'算定根拠の審査が必要'))].join('\n')]),[2400,7200]));
  }
  if(review){
    if(review.deltas.length)blocks.push(sub('追加施策と追加投資（同じ算定条件）'),table(['比較','追加施策','3年間の差額'],review.deltas.map(d=>[d.from+' → '+d.to,d.added.join('、'),d.amount]),[3000,4400,2200]));
    blocks.push(sub('目指す未来への適合度'),paragraph('評価基準：◎ 高い適合／○ 十分／△ 一部適合／× 困難／要確認 根拠・条件の確認が必要'));
    for(let i=0;i<review.fit.scenarios.length;i+=3){
      const names=review.fit.scenarios.slice(i,i+3),w=Math.floor(7000/names.length);
      blocks.push(table(['評価軸',...names],review.fit.rows.map(r=>[r.title,...r.values.slice(i,i+3)]),[2600,...names.map(()=>w)]));
    }
    if(review.recommendation)blocks.push(sub('atLIBからのご提案（判断候補）'),paragraph(review.recommendation.title+'：'+review.recommendation.rationale),
      paragraph('実現条件：'+review.recommendation.conditions.join('、')),paragraph('別案を選ぶ条件：'+review.recommendation.alternatives.join('、')));
    else blocks.push(paragraph('推奨案は未設定です。'));
  }
  blocks.push(heading('4. 年度別改善計画'),paragraph('着手時期に基づく計画候補です。後年度は再判断します。到達状態は期待する状態であり、実績ではありません。'));
  for(const s of layout.scenarios){
    blocks.push(sub(s.id+'｜'+s.title),table(['年度','テーマ・取り組み','到達状態・再判断','初期／運用／合計'],s.years.map(y=>[y.year+'年目',
      y.theme+'\n'+(y.activities.join('、')||'新規着手予定なし'),
      y.expected+'\n再判断：'+y.reassessment,
      '初期 '+y.initial+'\n運用 '+y.running+'\n合計 '+y.annual]),[1000,3300,3300,2000]));
    if(s.unplaced.length)blocks.push(paragraph('着手時期未配置：'+s.unplaced.join('、')));
  }
  if(review){
    blocks.push(heading('5. 改善効果の確認・経営判断事項'),paragraph('目標値は実測結果ではありません。実施後に測定し、次の投資を再判断します。'),
      table(['改善案','確認方法・目標'],layout.options.map(o=>[o.id+' '+o.title,o.verification]),[3400,6200]),
      sub('経営者に確認する事項（未決定）'),...review.decisionQuestions.map(paragraph),
      heading('付録｜根拠・参照一覧'));
    if(customer)blocks.push(paragraph('開示対象として選択された確認済み情報です。期待する変化や改善案の実施結果を証明するものではありません。'),
      table(['根拠','確認内容・取得元・確認日','関連する検討項目'],customer.entries.map(e=>[e.label,e.statement+'\n'+e.sourceDescription+'／'+e.confirmedDate,e.appliesTo.join('、')]),[1200,5000,3400]));
    else blocks.push(paragraph('同一参照をまとめ、対応する審査項目・原文IDを追跡可能にしています。'),
      table(['参照元','適用する審査項目・原文ID'],review.evidence.map(e=>[e.source,e.appliesTo.join('、')]),[3200,6400]));
    return blocks;
  }
  blocks.push(heading('5. 審査・確認事項'),paragraph('根拠審査・ACT審査・算定根拠確認・顧客判断は未承認です。確認対象は以下に集約します。'));
  if(layout.pending.length)blocks.push(table(['対象','確認事項'],layout.pending.map(p=>[p.label,p.text]),[3300,6300]));
  blocks.push(sub('参照元'),paragraph('経営上の意向：'+layout.futureSource.kind+' / '+layout.futureSource.id+' / version '+layout.futureSource.version),
    paragraph('改善提案と概算投資額の根拠は未審査。保存版 v'+layout.version+' の内部確認資料です。'));
  return blocks;
}

/** The customer report uses exactly the same reviewed section/table content
 * as the Word candidate. Never expose internal reference crosswalks. */
export function buildCustomerAssessmentReportBlocks<T>(input:DeliverableProjectionInput,layout:WorkspacePresentationLayout,
    disclosure:CustomerDisclosureProjection,writer:WorkspaceReportWriter<T>):T[]{
  assertCustomerDisclosure(input,layout,disclosure);
  enforceRenderSize(input);
  return workspaceReportBlocks(layout,disclosure,writer);
}

export async function renderPaidAssessmentWordDraft(input:DeliverableProjectionInput,workspaceLayout?:WorkspacePresentationLayout):Promise<PaidAssessmentWordDraft>{
  return renderWord(input,workspaceLayout);
}
/** Candidate only, never a release operation. The same reviewed layout and
 * tables are used; status and internal trace fields are excluded at rendering. */
export async function renderPaidAssessmentCustomerWordCandidate(input:DeliverableProjectionInput,layout:WorkspacePresentationLayout,disclosure:CustomerDisclosureProjection){
  assertCustomerDisclosure(input,layout,disclosure);
  const result=await renderWord(input,layout,disclosure);
  return {bytes:result.bytes,mimeType:result.mimeType,disclosureHash:disclosure.disclosureHash,status:'CUSTOMER_CANDIDATE' as const,customerReleaseAllowed:false as const};
}
async function renderWord(
  input: DeliverableProjectionInput,
  workspaceLayout?:WorkspacePresentationLayout,
  customer?:CustomerDisclosureProjection,
): Promise<PaidAssessmentWordDraft> {
  const projection = buildPaidAssessmentDeliverableProjection(input);
  enforceRenderSize(input);
  if(workspaceLayout)assertWorkspacePresentation(input,projection,workspaceLayout);

  const comparison = workspaceLayout || projection.futureComparison === undefined
    ? undefined
    : comparisonBlocks(
        projection.futureComparison,
        buildInvestmentDisplay(projection),
        buildScenarioPlanDisplay(projection),
      );

  if (
    comparison !== undefined &&
    textCharacterCount(input) + comparison.characters >
    MAX_TEXT_CHARACTERS
  ) {
    throw new TypeError(
      `rendered text characters must not exceed ${MAX_TEXT_CHARACTERS}`,
    );
  }

  const children: WordBlock[] = [
    new Paragraph({
      text: 'IT経営KAIZEN 改善計画書',
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
      spacing: { before: 1800, after: 480 },
    }),
    new Paragraph({
      children: [new TextRun({ text: projection.customerLabel,
        size: 30,
        bold: true,
        ...(comparison === undefined ? {} : { color: '31566F' }) })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 360 },
    }),
    new Paragraph({
      children: textRuns(customer?'経営判断に向けた改善方針と投資計画':projection.purpose),
      alignment: AlignmentType.CENTER,
      spacing: { after: 720, line: 360 },
    }),
    ...(!customer?[new Paragraph({
      children: [new TextRun({ text: INTERNAL_STATUS, bold: true, color: '9C0006', size: 28 })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 360 },
    })]:[]),
    new Paragraph({
      children: [new TextRun({
        text: '経営判断の候補は承認済みの判断ではありません。期待する変化は実測済みの変化ではありません。',
        size: 20,
      })],
      alignment: AlignmentType.CENTER,
      spacing: { after: 400 },
    }),
    new Paragraph({ children: [new PageBreak()] }),
    ...(!customer?[new Paragraph({
      text: '内部確認状況',
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 180 },
      keepNext: true,
    }),
    new Paragraph({
      children: [new TextRun({
        text: readinessLabels[projection.readiness],
        bold: true,
        color: projection.readiness === 'REVIEWABLE_DRAFT' ? '000000' : '9C0006',
        size: 26,
      })],
      spacing: { after: 180 },
    })]:[]),
  ];

  if(workspaceLayout){
    if(!customer)children.push(bodyParagraph(workspaceLayout.reviewed?'審査に基づく内部検討案・顧客提出不可。経営判断は未承認です。':'根拠未審査・顧客提出不可。確認事項は末尾に集約しています。'));
    children.push(...workspaceWordBlocks(workspaceLayout,customer));
  }else{
  if (projection.reviewReasons.length === 0) {
    children.push(bodyParagraph('正式承認・顧客納品前'));
  } else {
    children.push(new Paragraph({
      children: [new TextRun({ text: '内部レビュー理由', bold: true })],
      spacing: { after: 100 },
      keepNext: true,
    }));
    for (const reason of projection.reviewReasons) {
      children.push(new Paragraph({
        text: reason,
        bullet: { level: 0 },
        spacing: { after: 80 },
      }));
    }
  }

  for (const section of projection.sections) {
    children.push(new Paragraph({
      text: section.title,
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 360, after: 180 },
      keepNext: true,
    }));
    children.push(bodyParagraph(section.narrative));
    for (const statement of section.statements) {
      children.push(...statementParagraphs(statement));
    }
  }

  if (comparison !== undefined) {
    children.push(...comparison.body);
  }

  children.push(new Paragraph({
    text: '判断の根拠・参照一覧',
    heading: HeadingLevel.HEADING_1,
    ...(comparison === undefined
      ? {}
      : { pageBreakBefore: true }),
    spacing: { before: 420, after: 180 },
    keepNext: true,
  }));
  if (projection.evidenceIndex.length === 0) {
    children.push(bodyParagraph('参照情報はありません。'));
  } else {
    for (const entry of projection.evidenceIndex) {
      children.push(new Paragraph({
        children: [new TextRun({
          text: `${entry.statementId}｜${kindLabels[entry.kind]}`,
          bold: true,
        })],
        spacing: { before: 140, after: 70 },
        keepNext: true,
      }));
      if (entry.sources.length === 0) {
        children.push(new Paragraph({
          text: entry.kind === 'UNKNOWN'
            ? '未確認事項（現時点では根拠未取得）'
            : '根拠参照：未提示',
          spacing: { after: 80 },
        }));
      } else {
        for (const source of entry.sources) {
          children.push(new Paragraph({
            text: `${source.kind} / ${source.id} / version ${source.version}`,
            bullet: { level: 0 },
            spacing: { after: 70 },
          }));
        }
      }
    }
  }

  if (comparison !== undefined) {
    children.push(...comparison.evidence);
  }

  }

  const document = new Document({
    styles: {
      default: {
        document: {
          run: { ...JP_RUN, size: 22, color: '000000' },
          paragraph: { spacing: { after: 160, line: 360 } },
        },
        title: {
          run: {
            ...JP_RUN,
            color: comparison === undefined && !workspaceLayout ? '000000' : '31566F',
            bold: true,
          },
        },
        heading2: {run:{...JP_RUN,bold:true,color:'31566F'}},
        heading1: {
          run: {
            ...JP_RUN,
            color: comparison === undefined && !workspaceLayout ? '000000' : '31566F',
            bold: true,
          },
        },
      },
    },
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 },
        },
      },
      children,
    }],
  });
  const bytes = await Packer.toBuffer(document);

  return {
    reportId: projection.reportId,
    filename: filenameFor(projection.reportId),
    mimeType: MIME_TYPE,
    bytes,
    readiness: projection.readiness,
    reviewReasons: [...projection.reviewReasons],
    sectionCount: projection.sections.length,
    status: 'INTERNAL_REVIEW_DRAFT',
  };
}
