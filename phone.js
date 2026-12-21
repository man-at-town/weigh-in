// What differs on iPhone and iPad. Safari has no Bluetooth for web pages, so
// the scale only works there in a browser that adds it, such as Bluefy.
export function isIos(nav = navigator) {
  // An iPad can call itself a Mac, but Macs have no touch screen.
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

export const bluefyLink = (address) => `bluefy://open?url=${encodeURIComponent(address.split('#')[0])}`;

// Bluefy rejects short numbers as Bluetooth ids. The full form works everywhere.
export const longId = (short) => `0000${short.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;

// Name filters are not reliable in Bluefy, so there the person picks from every device nearby.
export function scaleRequest(ios) {
  const optionalServices = [longId(0xfff0), longId(0x180f)];
  return ios ? { acceptAllDevices: true, optionalServices } : { filters: [{ namePrefix: 'Cult' }], optionalServices };
}

// Bluefy can reject with a bare number or text instead of an Error.
export function connectError(error) {
  const text = typeof error === 'object' ? error?.message ?? '' : String(error ?? '');
  if (error?.name === 'NotFoundError' || text === '2' || /cancel/i.test(text)) {
    return 'No scale picked. Step on it to wake it, then connect again.';
  }
  return `Could not connect${text ? `: ${text.replace(/\.?$/, '.')}` : '.'} Close the Cult app, then try again.`;
}

// Hands a file to the person: 'saved', 'cancelled', or 'again' when the browser wants a fresh tap.
export async function saveFile(file) {
  // Browsers on iOS can ignore downloads without saying so. The share sheet has 'Save to Files'.
  if (isIos() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return 'saved';
    } catch (error) {
      if (error.name === 'AbortError') return 'cancelled';
      if (error.name === 'NotAllowedError') return 'again';
      throw error;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  return 'saved';
}
