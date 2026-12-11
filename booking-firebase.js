import {firebaseConfig} from './firebase-config.js?v=5';
const PLOTS='lan28_public_plot_status';
const SETTINGS='lan28_settings';
const SDK='https://www.gstatic.com/firebasejs/12.7.0/';
const validStatus={available:'',reserved:'r',sold:'s'};
const err=code=>Object.assign(new Error(code),{code});

export async function connectBooking({codes,onState,onMarking}){
  const conf=firebaseConfig;
  if(!conf||!['apiKey','authDomain','projectId','appId'].every(k=>typeof conf[k]==='string'&&conf[k].trim()&&!conf[k].includes('...'))){
    onState('unconfigured');return null;
  }
  onState('loading');
  const [{initializeApp},F]=await Promise.all([import(SDK+'firebase-app.js'),import(SDK+'firebase-firestore.js')]);
  const app=initializeApp(conf,'lan28-public-marking');
  const db=F.getFirestore(app),known=new Set(codes);
  let isLive=false,allowed=false,everLive=false,authPending;
  function state(s,d){isLive=s==='live';onState(s,d)}
  const slow=setTimeout(()=>{if(!everLive)state('offline')},12000);
  F.onSnapshot(F.collection(db,PLOTS),{includeMetadataChanges:true},snap=>{
    if(snap.metadata.hasPendingWrites)return;
    if(snap.metadata.fromCache){if(everLive)state('offline');return}
    clearTimeout(slow);
    const statuses=Object.create(null);
    for(const row of snap.docs){
      const s=row.data().status;
      if(known.has(row.id)&&Object.prototype.hasOwnProperty.call(validStatus,s))statuses[row.id]=validStatus[s];
    }
    if(Object.keys(statuses).length!==known.size){state('incomplete');return}
    everLive=true;state('live',statuses);
  },e=>{clearTimeout(slow);state(e.code==='permission-denied'?'denied':'offline')});
  F.onSnapshot(F.doc(db,SETTINGS,'public_marking'),{includeMetadataChanges:true},snap=>{
    if(snap.metadata.fromCache)return;
    allowed=!snap.exists()||snap.data().enabled===true;
    onMarking(allowed);
  },()=>{allowed=false;onMarking(false,true)});

  // Opening the map never creates an account; the first edit starts a
  // credential-free anonymous session scoped to this app and browser.
  async function ensureWriteSession(){
    if(!authPending)authPending=(async()=>{
      const A=await import(SDK+'firebase-auth.js');
      const auth=A.getAuth(app);
      await auth.authStateReady();
      if(!auth.currentUser?.isAnonymous){
        if(auth.currentUser)await A.signOut(auth);
        await A.signInAnonymously(auth);
      }
      if(!auth.currentUser?.isAnonymous)throw err('permission-denied');
    })().finally(()=>{authPending=undefined});
    return authPending;
  }
  return {
    async change(code,expected,next){
      if(!isLive||!allowed)throw err('permission-denied');
      if(!known.has(code)||!['available','reserved'].includes(expected)||next!==(expected==='available'?'reserved':'available'))
        throw err('ksv-conflict');
      await ensureWriteSession();
      if(!allowed)throw err('permission-denied');
      const ref=F.doc(db,PLOTS,code);
      await F.runTransaction(db,async transaction=>{
        const current=await transaction.get(ref);
        if(!current.exists()||current.data().status!==expected)throw err('ksv-conflict');
        transaction.update(ref,{status:next,updatedAt:F.serverTimestamp()});
      });
    }
  };
}
