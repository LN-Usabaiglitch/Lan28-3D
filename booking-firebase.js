import {firebaseConfig} from './firebase-config.js';
const PLOTS='lan28_public_plot_status';
const STAFF='lan28_booking_staff';
const SDK='https://www.gstatic.com/firebasejs/12.7.0/';
const validStatus={available:'',reserved:'r',sold:'s'};
const err=code=>Object.assign(new Error(code),{code});

export async function connectBooking({codes,onState,onStaff}){
  const conf=firebaseConfig;
  if(!conf||!['apiKey','authDomain','projectId','appId'].every(k=>typeof conf[k]==='string' && conf[k].trim() && !conf[k].includes('...'))){
    onState('unconfigured');return null;
  }
  onState('loading');
  const [{initializeApp},A,F]=await Promise.all([
    import(SDK+'firebase-app.js'),import(SDK+'firebase-auth.js'),import(SDK+'firebase-firestore.js')
  ]);
  const app=initializeApp(conf,'lan28-reservation');
  const auth=A.initializeAuth(app,{persistence:A.browserSessionPersistence});
  const db=F.getFirestore(app);
  const known=new Set(codes);
  let activeUid=null,staffOff=null,staffNext=null,isLive=false;
  function state(s,d){isLive=s==='live';onState(s,d)}
  function staff(uid){activeUid=uid;onStaff(Boolean(uid))}
  let everLive=false;
  const slowTimer=setTimeout(()=>{if(!everLive)state('offline');},12000);
  F.onSnapshot(F.collection(db,PLOTS),{includeMetadataChanges:true},snap=>{
    if(snap.metadata.hasPendingWrites)return;
    if(snap.metadata.fromCache){
      if(everLive)state('offline');
      return;
    }
    clearTimeout(slowTimer);
    const statuses=Object.create(null);
    for(const row of snap.docs){
      const s=row.data().status;
      if(known.has(row.id)&&Object.prototype.hasOwnProperty.call(validStatus,s))statuses[row.id]=validStatus[s];
    }
    if(Object.keys(statuses).length!==known.size){state('incomplete');return}
    everLive=true;state('live',statuses);
  },()=>{clearTimeout(slowTimer);state('offline')});
  function watchStaff(user){
    staffOff?.();staffOff=null;staffNext=user?.uid||null;staff(null);
    if(!user)return;
    const uid=user.uid, membership=F.doc(db,STAFF,uid);
    staffOff=F.onSnapshot(membership,{includeMetadataChanges:true},snapshot=>{
      if(auth.currentUser?.uid!==uid || staffNext!==uid)return;
      staff(!snapshot.metadata.fromCache&&snapshot.exists()&&snapshot.data().active===true?uid:null);
    },()=>{if(staffNext===uid)staff(null)});
  }
  A.onAuthStateChanged(auth,watchStaff);

  return {
    async login(email,password){
      const {user}=await A.signInWithEmailAndPassword(auth,email,password);
      try{
        const membership=await F.getDocFromServer(F.doc(db,STAFF,user.uid));
        if(!membership.exists()||membership.data().active!==true)throw err('ksv-not-staff');
        if(auth.currentUser?.uid!==user.uid)throw err('ksv-not-staff');
        staff(user.uid);
      }catch(error){
        await A.signOut(auth);throw error;
      }
    },
    async logout(){staff(null);await A.signOut(auth)},
    async change(code,expected,next){
      if(!isLive||!activeUid||auth.currentUser?.uid!==activeUid)throw err('permission-denied');
      if(!known.has(code)||!['available','reserved'].includes(expected)||next!==(expected==='available'?'reserved':'available'))
        throw err('ksv-conflict');
      const ref=F.doc(db,PLOTS,code);
      await F.runTransaction(db,async transaction=>{
        const current=await transaction.get(ref);
        if(!current.exists()||current.data().status!==expected)throw err('ksv-conflict');
        transaction.update(ref,{status:next,updatedAt:F.serverTimestamp()});
      });
    }
  };
}
