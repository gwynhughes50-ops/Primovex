// What the work PC's pickup last did, shared between the background job (DesktopAnimaHost) and the Send to Anima page that shows it.
let status = { at: 0, waiting: 0, delivered: 0, problem: "", running: false };
const listeners = new Set();
export const getPickupStatus = () => status;
export const setPickupStatus = (next) => { status = { ...status, ...next }; listeners.forEach((fn) => fn(status)); };
export const subscribePickupStatus = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
