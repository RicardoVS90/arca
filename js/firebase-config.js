// Datos del proyecto de Firebase (Consola de Firebase → Configuración del proyecto → Tus apps → Web).
// No son contraseñas: la seguridad la dan las reglas de Firestore (archivo firestore.rules).
// Si se pone null, la parte "Jugar en línea" muestra que todavía no está configurada.
// (No se incluye measurementId: la app no usa Google Analytics.)
window.FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCtd83qdDmsmzATla-4Dt37qTIb-chGI-k',
  authDomain: 'arca-juegos-biblicos.firebaseapp.com',
  projectId: 'arca-juegos-biblicos',
  storageBucket: 'arca-juegos-biblicos.firebasestorage.app',
  messagingSenderId: '504804445539',
  appId: '1:504804445539:web:1052389d68cff3d091d756'
};

// Entrar con Google en Android: "ID de cliente web" del proveedor Google
// (Consola de Firebase → Authentication → Método de acceso → Google → Configuración del SDK web).
// Termina en .apps.googleusercontent.com. Si queda null, en el APK la cuenta de Google avisa que no está disponible.
// (En la versión web no hace falta: Firebase lo resuelve solo.)
window.GOOGLE_CLIENTE_WEB = '504804445539-sli1cm1gt7gildust7n2ls7l7mer7jv7.apps.googleusercontent.com';
