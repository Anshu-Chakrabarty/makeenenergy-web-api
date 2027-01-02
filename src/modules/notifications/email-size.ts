/**
 * Encoded mail size. A file grows by about one third in Base64. The company relay is treated as
 * a 10 MB message: when the encoded file plus the text would pass that, the mail carries a
 * sign-in link instead of the attachment.
 */
export const EMAIL_MESSAGE_MAX_BYTES = 10 * 1024 * 1024;

export function encodedAttachmentBytes(sizeBytes: number): number {
  return Math.ceil(sizeBytes / 3) * 4;
}

export function emailFitsAttachment(fileBytes: number, text: string, subject: string): boolean {
  const body = Buffer.byteLength(text, 'utf8') + Buffer.byteLength(subject, 'utf8');
  return encodedAttachmentBytes(fileBytes) + body <= EMAIL_MESSAGE_MAX_BYTES;
}
