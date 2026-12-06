const parts = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-ANTIVIRUS-TEST-FILE", "!$H+H*"];

/**
 * The 68 byte EICAR antivirus test file (https://www.eicar.org/download-anti-malware-testfile/),
 * built from parts so that checking out the repository does not trip a virus scanner. It is not a
 * virus, every scanner reports it as a threat, GuardDuty included. Detection needs it at the start
 * of the file.
 */
export function createEicar(): Uint8Array<ArrayBuffer> {
  const bytes = new TextEncoder().encode(parts.join(""));
  if (bytes.byteLength !== 68) throw new Error("The EICAR test file must have 68 bytes");
  return new Uint8Array(bytes);
}
