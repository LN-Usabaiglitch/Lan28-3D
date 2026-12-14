import {firebaseConfig} from './firebase-config.js?v=lan28-staff1';
const SDK='https://www.gstatic.com/firebasejs/12.7.0/';
const PLOTS='lan28_public_plot_status', SETTINGS='lan28_settings';
const error=code=>Object.assign(new Error(code),{code});
export async function connectBooking({codes,onState,onMarking,onEditor}){
 const [B,F,A]=await Promise.all(['firebase-app.js','firebase-firestore.js','firebase-auth.js'].map(f=>import(SDK+f)));
 const app=B.initializeApp(firebaseConfig,'lan28-staff'),db=F.getFirestore(app),auth=A.getAuth(app),known=new Set(codes);
 let snapshot=null, initialized=false,live=false,editor=false,markEnabled=false,seq=0;
 function state(value,status){live=value==='live';onState(value,status);}
 function refresh(){
   if(!snapshot||!initialized)return;
   const statuses=Object.fromEntries([...known].map(c=>[c,'']));
   for(const row of snapshot.docs){
     if(!known.has(row.id)||!['available','reserved','sold'].includes(row.data().status)){state('incomplete');return;}
     statuses[row.id]=({available:'',reserved:'r',sold:'s'})[row.data().status];
   }
   clearTimeout(timeout);state('live',statuses);
 }
 const timeout=setTimeout(()=>{if(!live)state('offline');},12000);
 F.onSnapshot(F.collection(db,PLOTS),{includeMetadataChanges:true},s=>{
   if(s.metadata.hasPendingWrites)return;
   if(s.metadata.fromCache){snapshot=null;if(live)state('offline');return;}
   snapshot=s;refresh();
 },e=>{clearTimeout(timeout);snapshot=null;state(e.code==='permission-denied'?'denied':'offline');});
 F.onSnapshot(F.doc(db,SETTINGS,'public_marking'),{includeMetadataChanges:true},s=>{
   if(s.metadata.fromCache){initialized=false;markEnabled=false;onMarking(false);if(live)state('offline');return;}
   initialized=s.exists()&&s.data().initialized===true;
   markEnabled=initialized&&s.data().enabled===true;
   onMarking(markEnabled);
   if(!initialized){clearTimeout(timeout);state('incomplete');}else refresh();
 },()=>{clearTimeout(timeout);initialized=false;markEnabled=false;onMarking(false,true);state('denied');});
 A.onAuthStateChanged(auth,async user=>{
   const now=++seq;editor=false;onEditor(user?'checking':'signedout');
   if(!user)return;
   try{
     const gate=await F.getDocFromServer(F.doc(db,SETTINGS,'editor_access'));
     if(now!==seq)return;
     editor=gate.exists()&&gate.data().enabled===true;
     onEditor(editor?'editor':'viewer');
   }catch{if(now===seq)onEditor('viewer');}
 });
 return {
   signIn:()=>A.signInWithPopup(auth,new A.GoogleAuthProvider()),
   signOut:()=>A.signOut(auth),
   async change(code,expected,next){
     if(!editor||!live||!initialized||!markEnabled)throw error('permission-denied');
     if(!known.has(code)||!['available','reserved'].includes(expected)||next!==(expected==='available'?'reserved':'available'))throw error('ksv-conflict');
     const ref=F.doc(db,PLOTS,code);
     await F.runTransaction(db,async tx=>{
       const row=await tx.get(ref),status=row.exists()?row.data().status:'available';
       if(status!==expected)throw error('ksv-conflict');
       tx.set(ref,{status:next,updatedAt:F.serverTimestamp()});
     });
   }
 };
}
