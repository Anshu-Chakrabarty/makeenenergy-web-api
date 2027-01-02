import { buildRecordPdf } from './report-file';

describe('buildRecordPdf', () => {
  it('draws a wrapped field and a cylinder table without failing', async () => {
    const body = await buildRecordPdf({
      reportName: 'Monthly MIS — Test plant, March 2026',
      subtitle: 'Status Approved',
      reportId: 'RPT-TEST',
      generatedAt: new Date('2026-03-02T00:00:00Z'),
      sections: [
        {
          title: 'A long section',
          items: [
            {
              no: 1,
              label: 'A label that is long enough to wrap onto a second line in the record PDF',
              value: 'A value that is also long enough to wrap without overlapping the label',
            },
            { no: 49, label: 'Power factor', value: '0.950' },
          ],
        },
        {
          title: 'Cylinder testing and closing inventory',
          items: [],
          table: {
            headers: ['Item', '14.2 kg', '19 kg'],
            rows: [
              ['Due for pressure testing (generated)', '12', '—'],
              ['Closing inventory, scrap CVR', '0', '4'],
            ],
          },
        },
        {
          title: 'Closing inventory, parts',
          items: [{ no: 105, label: 'Closing inventory, scrap CVR — SC Valve', value: '3 nos' }],
        },
      ],
    });
    expect(body.subarray(0, 4).toString('latin1')).toBe('%PDF');
    expect(body.length).toBeGreaterThan(500);
  });
});
