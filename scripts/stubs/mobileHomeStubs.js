// Stand-ins so the phone home can be rendered in a test with no Firebase or sign-in.
export const stub = { role: "Practice Manager", capabilities: ["*"], displayName: "Gwyn Hughes", sars: [], concerns: [], items: [], notes: [] };
export const useAuth = () => ({ role: stub.role, capabilities: stub.capabilities, displayName: stub.displayName, user: { uid: "me" }, can: (id) => stub.capabilities.includes("*") || stub.capabilities.includes(id) });
export const useSenseSession = () => ({ activeSenseSession: null });
export const db = {};
export const isSafeSyntheticMode = () => false;
export const collection = () => ({});
export const limit = () => ({});
export const orderBy = () => ({});
export const query = () => ({});
export const onSnapshot = () => () => {};
export const subscribeConcerns = () => () => {};
export const useStock = () => ({ allItems: stub.items });
export const useNotifications = () => ({ rows: stub.notes });
export const useExpirySettings = () => ({});
export default useStock;
export const Timestamp = { fromDate: (d) => d };
export const doc = () => ({});
export const getDoc = async () => ({ exists: () => false, data: () => ({}) });
export const setDoc = async () => {};
export const getFirestore = () => ({});
export const where = () => ({});
export const normalizeStockItemCategory = () => ({ category: "general" });
export const SAR_COLLECTION = "governance_sars";
export const auth = { currentUser: null };

export const useCoshhSubstances = () => ({ list: stub.coshh || null, error: "" });

export const useStockTakes = () => ({ list: stub.takes || [], error: "" });

export const useComplianceIncidents = () => ({ list: stub.incidents || [], error: "" });

export const useCertificates = () => ({ list: stub.certificates || null, error: "" });

// the Orb's status provider reads the whole practice; the phone home only needs the chips it works out
import { buildAttention } from "../../src/mobile/homeAttention.js";
export const useOrbStatus = () => ({ chips: buildAttention({ ...(stub.attention || {}), now: new Date() }), level: "green", signals: [] });

// the phone home asks whether this person is on the reception rota (the team's access is on, and weeks are published to them)
export const subscribeTeamAccess = (onData) => { onData?.(stub.rotaAccess === true); return () => {}; };
export const subscribeMyPublished = (uid, onData) => { onData?.(stub.rotaWeeks || {}); return () => {}; };
export const teamUid = (uid) => uid;

// the phone home asks whether this person has a laptop
export const subscribeMyLaptops = (uid, onData) => { onData?.(stub.laptops || []); return () => {}; };
export const useSarsToChase = () => ({ canChase: !!stub.canChase, rows: [], byId: new Map(), loading: false, error: "", reload: async () => {} });

// the phone home saves the person's own tile arrangement
export const updateDoc = async () => {};
export const deleteField = () => null;
