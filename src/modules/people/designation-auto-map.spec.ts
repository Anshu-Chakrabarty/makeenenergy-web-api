import { suggestedRoleNames } from './designation-auto-map';

const ROLES = [
  'Admin',
  'Plant Manager',
  'Dy Plant Incharge',
  'Maintenance Officer',
  'Operation Officer',
  'Sr. Operations and Maintenance Officer',
  'Accounts Officer',
  'Asst Manager HSSE',
  'Safety Officer',
  'QHSE Head',
  'FM Co-ordinator',
  'Zonal Manager',
  'Management',
  'Staff',
] as const;

describe('suggestedRoleNames', () => {
  it('matches the portal role when KEKA title is the same name', () => {
    expect(suggestedRoleNames('Accounts Officer', ROLES)).toEqual(['Accounts Officer']);
    expect(suggestedRoleNames('Admin', ROLES)).toEqual(['Admin']);
    expect(suggestedRoleNames('Zonal Manager', ROLES)).toEqual(['Zonal Manager']);
  });

  it('normalises & vs and and dashes', () => {
    expect(suggestedRoleNames('Sr. Operations & Maintenance Officer', ROLES)).toEqual([
      'Sr. Operations and Maintenance Officer',
    ]);
  });

  it('maps common Sr. / seed aliases', () => {
    expect(suggestedRoleNames('Sr. Maintenance Officer', ROLES)).toEqual(['Maintenance Officer']);
    expect(suggestedRoleNames('Sr. Safety Officer', ROLES)).toEqual(['Safety Officer']);
    expect(suggestedRoleNames('Accounts Executive', ROLES)).toEqual(['Accounts Officer']);
    expect(suggestedRoleNames('Assistant Plant Manager', ROLES)).toEqual(['Dy Plant Incharge']);
    expect(suggestedRoleNames('Staff Head', ROLES)).toEqual(['Staff']);
  });

  it('returns empty when nothing fits', () => {
    expect(suggestedRoleNames('Trainee Engineer', ROLES)).toEqual([]);
  });
});
