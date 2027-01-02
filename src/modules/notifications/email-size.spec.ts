import { emailFitsAttachment, encodedAttachmentBytes } from './email-size';

describe('notice email size', () => {
  it('counts Base64 growth and keeps a 10 MB file off the attachment', () => {
    expect(encodedAttachmentBytes(3)).toBe(4);
    expect(encodedAttachmentBytes(10 * 1024 * 1024)).toBeGreaterThan(10 * 1024 * 1024);
    expect(emailFitsAttachment(10 * 1024 * 1024, 'hello', 'Notice')).toBe(false);
    expect(emailFitsAttachment(1024, 'hello', 'Notice')).toBe(true);
  });
});
