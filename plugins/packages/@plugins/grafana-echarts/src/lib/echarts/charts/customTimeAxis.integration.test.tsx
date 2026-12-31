import { createTheme, type DataFrame, dateTime, FieldMatcherID, FieldType, toDataFrame } from '@grafana/data';
import { type EChartsOption } from 'echarts';
import { type TimeAxisBaseOption } from 'echarts/types/src/coord/axisCommonTypes';
import { cartesianChartModule } from 'lib/echarts/charts/cartesian';
import { timelineChartModule } from 'lib/echarts/charts/timeline';
import { type ChartContext } from 'lib/echarts/charts/types';
import { type EChartsType, init } from 'lib/echarts/echarts';
import { startRangePreview } from 'lib/components/hooks/rangePreview';
import { showAxisRange } from 'lib/components/hooks/useTimeAxisPan';
import { applyGrafanaFieldDefaults } from 'test/panel';
import { registerTestFamily } from 'test/registerTestFamily';

registerTestFamily('cartesian');
registerTestFamily('timeline');

const START = Date.UTC(2026, 0, 1);
const HOUR = 60 * 60 * 1000;

function frame(unit?: string, span = 6 * HOUR): DataFrame {
  return toDataFrame({
    fields: [
      { name: 'Time', type: FieldType.time, values: [START, START + span / 2], config: { unit } },
      { name: 'Value', type: FieldType.number, values: [1, 2] },
    ],
  });
}

type Panel = 'line' | 'timeline';

function context(panel: Panel, frames: DataFrame[], span = 6 * HOUR, timeZone = 'utc'): ChartContext {
  const from = dateTime(START);
  const to = dateTime(START + span);
  return {
    frames,
    family: panel === 'line' ? 'cartesian' : 'timeline',
    seriesType: panel === 'line' ? 'line' : 'custom',
    theme: createTheme(),
    timeZone,
    timeRange: { from, to, raw: { from, to } },
    options: { seriesType: panel === 'line' ? 'line' : 'custom' },
    formatValue: (value: number) => ({ text: String(value) }),
    fieldConfig: { defaults: {}, overrides: [] },
    replaceVariables: (value: string) => value,
  } as unknown as ChartContext;
}

function build(
  panel: Panel,
  frames: DataFrame[],
  span = 6 * HOUR,
  timeZone = 'utc',
  plotWidth?: number
): EChartsOption {
  const ctx = context(panel, frames, span, timeZone);
  const parts = { isGrafanaLegend: true, plotWidth, plotHeight: 300 };
  const option =
    panel === 'line' ? cartesianChartModule.buildOption(ctx, parts) : timelineChartModule.buildOption(ctx, parts);
  if (!option) {
    throw new Error('No chart option');
  }
  return option as EChartsOption;
}

function axisOf(option: EChartsOption): TimeAxisBaseOption {
  return (Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis) as TimeAxisBaseOption;
}

function label(axis: TimeAxisBaseOption, time: number): string {
  const formatter = axis.axisLabel?.formatter as ((value: number) => string) | undefined;
  if (typeof formatter !== 'function') {
    throw new Error('No axis label formatter');
  }
  return formatter(time);
}

describe.each<Panel>(['line', 'timeline'])('custom time axis units: %s', (panel) => {
  it('formats labels with the time field unit and the panel time zone', () => {
    const frames = applyGrafanaFieldDefaults([frame()], {
      defaults: {},
      overrides: [
        {
          matcher: { id: FieldMatcherID.byName, options: 'Time' },
          properties: [{ id: 'unit', value: 'time:MM/DD HH:mm' }],
        },
      ],
    });
    for (const width of [undefined, 600]) {
      const axis = axisOf(build(panel, frames, 6 * HOUR, 'Asia/Tehran', width));
      expect(label(axis, START + 2 * HOUR)).toBe('01/01 05:30');
    }
  });

  it('uses a long custom format across several days', () => {
    const span = 14 * 24 * HOUR;
    const axis = axisOf(build(panel, [frame('time:YYYY-MM-DD HH:mm', span)], span, 'utc', 1200));
    expect(label(axis, START + 48 * HOUR)).toBe('2026-01-03 00:00');
  });

  it.each([undefined, 'short', 'suffix: units'])('keeps default labels when the time field unit is %s', (unit) => {
    const data = frame(unit);
    // A time unit on a value field does not format the x axis.
    data.fields[1].config.unit = 'time:YYYY';
    const axis = axisOf(build(panel, [data], 6 * HOUR, 'utc', 1200));
    expect(label(axis, START + 2 * HOUR)).toBe('02:00');
    expect(axis.axisLabel?.customValues).toEqual([
      START,
      START + 30 * 60 * 1000,
      START + HOUR,
      START + 90 * 60 * 1000,
      START + 2 * HOUR,
      START + 150 * 60 * 1000,
      START + 3 * HOUR,
      START + 210 * 60 * 1000,
      START + 4 * HOUR,
      START + 270 * 60 * 1000,
      START + 5 * HOUR,
      START + 330 * 60 * 1000,
      START + 6 * HOUR,
    ]);
  });

  it('draws non-overlapping labels and fewer labels for a wider custom format', () => {
    const draw = (unit: string) => {
      const dom = document.createElement('div');
      document.body.appendChild(dom);
      const chart = init(dom, undefined, { renderer: 'canvas', width: 700, height: 300 });
      try {
        chart.setOption({ ...build(panel, [frame(unit)], 6 * HOUR, 'utc', 550), animation: false });
        const labels: Array<{ text: string; left: number; right: number }> = [];
        for (const element of chart.getZr().storage.getDisplayList(true)) {
          const text = 'text' in element.style ? String(element.style.text ?? '') : '';
          if (/^\d\d$/.test(text) || /^2026-\d\d-\d\d \d\d:\d\d:\d\d$/.test(text)) {
            if (element.ignore || element.invisible) {
              continue;
            }
            const rect = element.getBoundingRect().clone();
            rect.applyTransform(element.getComputedTransform());
            labels.push({ text, left: rect.x, right: rect.x + rect.width });
          }
        }
        return labels.sort((left, right) => left.left - right.left);
      } finally {
        chart.dispose();
        dom.remove();
      }
    };
    const short = draw('time:HH');
    const long = draw('time:YYYY-MM-DD HH:mm:ss');
    expect(short.map((l) => l.text)).toEqual(['01', '02', '03', '04', '05']);
    expect(long.map((l) => l.text)).toEqual(['2026-01-01 03:00:00']);
    for (let i = 1; i < short.length; i++) {
      expect(short[i - 1].right).toBeLessThan(short[i].left);
    }
  });
});

describe('custom time axis units during a range change', () => {
  let dom: HTMLDivElement;
  let chart: EChartsType;

  beforeEach(() => {
    dom = document.createElement('div');
    document.body.appendChild(dom);
    chart = init(dom, undefined, { renderer: 'canvas', width: 700, height: 300 });
  });

  afterEach(() => {
    chart.dispose();
    dom.remove();
  });

  it('keeps the custom format in the preview and after panning', () => {
    chart.setOption({ ...build('line', [frame('time:DD/MM HH:mm')], 6 * HOUR, 'utc', 550), animation: false });
    const range = { from: START + HOUR, to: START + 7 * HOUR };
    const preview = startRangePreview(chart, { from: START, to: START + 6 * HOUR }, 'utc', 550);
    expect(preview).not.toBeNull();
    preview!.show(range);
    const texts = Array.from(dom.querySelectorAll('span')).map((span) => span.textContent);
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.every((text) => /^01\/01 \d\d:\d\d$/.test(text ?? ''))).toBe(true);
    preview!.clear();

    showAxisRange(chart, range, 'utc', 550);
    expect(label(axisOf(chart.getOption() as EChartsOption), START + 2 * HOUR)).toBe('01/01 02:00');
  });
});
