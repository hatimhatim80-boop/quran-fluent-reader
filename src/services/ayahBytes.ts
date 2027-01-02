/** Capacitor returns binary files and HTTP arraybuffers as base64 on Android.
 * Decode one verse at a time. Never use a data: URI or inject it into HTML. */
export function mp3FromBase64(data: string): Blob {
  const bytes = atob(data);
  const buffer = new Uint8Array(bytes.length);
  for (let i=0; i<bytes.length; i++) buffer[i]=bytes.charCodeAt(i);
  return new Blob([buffer],{type:'audio/mpeg'});
}
