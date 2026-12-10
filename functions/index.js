// resetPassword: lets a signed-in administrator give an employee a new temporary password.
// Only the Firebase Admin SDK can change somebody else's password, so this has to run on the server.
const crypto = require('crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');

admin.initializeApp();

exports.resetPassword = onCall(async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const db = admin.firestore();

  // The caller must be an administrator
  const me = await db.collection('profiles').doc(request.auth.uid).get();
  if (!me.exists || me.data().role !== 'admin') throw new HttpsError('permission-denied', 'Only an administrator can reset passwords.');

  const uid = request.data && request.data.uid;
  if (typeof uid !== 'string' || !uid) throw new HttpsError('invalid-argument', 'No person chosen.');
  const target = await db.collection('profiles').doc(uid).get();
  if (!target.exists) throw new HttpsError('not-found', 'That person has no login.');

  // A new six-digit temporary password; the person must replace it when they sign in
  const tempPassword = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await admin.auth().updateUser(uid, { password: tempPassword });
  await target.ref.update({ mustChangePassword: true });
  return { ok: true, tempPassword, displayName: target.data().displayName || '' };
});
