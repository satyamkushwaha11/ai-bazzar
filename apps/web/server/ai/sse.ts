/**
 * Emit a finished reply as if it were being typed.
 *
 * Replies are verified in full before the buyer sees them (see
 * persona.generateShopkeeperReply), so there are no model tokens to forward.
 * Releasing the checked text a few words at a time keeps the "someone is
 * typing" feel of streaming without ever showing an unchecked word.
 */
export async function emitTyped(send: (text: string) => void, text: string, wordsPerChunk = 3, delayMs = 22) {
  const parts = text.split(/(\s+)/); // keep whitespace so markdown survives intact
  let buf = '';
  let words = 0;
  for (const p of parts) {
    buf += p;
    if (p.trim()) words += 1;
    if (words >= wordsPerChunk) {
      send(buf);
      buf = '';
      words = 0;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  if (buf) send(buf);
}
