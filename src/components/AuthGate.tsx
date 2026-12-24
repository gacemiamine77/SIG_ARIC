import { useState } from 'react';
import { Languages, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { type AuthStatusPayload, type AuthUser, loginAdmin, setupAdmin } from '../api';
import { useUi } from '../i18n/UiContext';

export function AuthGate({
  status,
  onAuthenticated,
}: {
  status: AuthStatusPayload;
  onAuthenticated: (user: AuthUser) => void;
}) {
  const { lang, theme, t, toggleLang, toggleTheme } = useUi();
  const ar = lang === 'ar';

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSetup = status.needsSetup;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSetup) {
      if (password.length < 8) {
        setError(
          ar
            ? 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.'
            : 'Le mot de passe doit contenir au moins 8 caractères.',
        );
        return;
      }
      if (password !== confirmPassword) {
        setError(
          ar
            ? 'كلمتا المرور غير متطابقتين.'
            : 'Les deux mots de passe ne correspondent pas.',
        );
        return;
      }
    }

    setBusy(true);
    try {
      const res = isSetup
        ? await setupAdmin({ username: username.trim() || 'admin', password, confirmPassword })
        : await loginAdmin({ username: username.trim() || 'admin', password });
      setPassword('');
      setConfirmPassword('');
      onAuthenticated(res.user);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : ar
            ? 'تعذّر تسجيل الدخول.'
            : 'Impossible d’ouvrir la session.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex flex-col justify-center items-center p-5">
      <div className="w-full max-w-[440px] bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-md bg-blue-50 border border-blue-200 flex items-center justify-center text-[#1E40AF] shrink-0">
              {isSetup ? <ShieldCheck className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">{t.brand}</div>
              <div className="text-[11px] text-slate-500 truncate">
                {ar ? 'بوابة الدخول الآمن' : 'Accès sécurisé à la plateforme'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              className="flex items-center gap-1 px-2 py-1 border border-slate-200 bg-white rounded text-[11px] text-slate-700 hover:border-[#1E40AF] hover:text-[#1E40AF]"
              aria-label={ar ? 'Passer en français' : 'Passer en arabe'}
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{t.langSwitchLabel}</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="p-1.5 border border-slate-200 bg-white rounded text-slate-700 hover:border-[#1E40AF] hover:text-[#1E40AF]"
              aria-label={theme === 'dark' ? 'Activer le thème clair' : 'Activer le thème sombre'}
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-slate-900">
              {isSetup
                ? ar
                  ? 'تهيئة حساب المدير'
                  : 'Initialisation de l’administrateur'
                : ar
                  ? 'تسجيل الدخول الآمن'
                  : 'Connexion sécurisée'}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isSetup
                ? ar
                  ? 'لم يتم ضبط كلمة مرور على الخادم بعد. عيّن الآن كلمة مرور مدير المنصة لحماية الخريطة والبيانات وعمليات الإضافة والتعديل والحذف.'
                  : 'Aucun mot de passe administrateur n’est encore configuré. Définissez votre mot de passe pour protéger la carte, les données et les opérations d’ajout, modification et suppression.'
                : ar
                  ? 'أدخل بيانات الاعتماد للوصول إلى الخريطة التفاعلية وإدارة البنيات التحتية الحساسة.'
                  : 'Saisissez vos identifiants pour accéder à la carte interactive et à la gestion des infrastructures critiques.'}
            </p>
          </div>

          {error && (
            <div className="text-xs rounded-md px-3.5 py-2.5 bg-red-50 border border-red-200 text-red-900">
              {error}
            </div>
          )}

          <label className="block text-xs text-slate-700">
            {ar ? 'اسم المستخدم' : 'Identifiant'}
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              dir="ltr"
              className="mt-1 w-full border border-slate-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-[#1E40AF]"
            />
          </label>

          <label className="block text-xs text-slate-700">
            {ar ? 'كلمة المرور' : 'Mot de passe'}
            <input
              type="password"
              required
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={isSetup ? 8 : 1}
              dir="ltr"
              className="mt-1 w-full border border-slate-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-[#1E40AF]"
            />
          </label>

          {isSetup && (
            <label className="block text-xs text-slate-700">
              {ar ? 'تأكيد كلمة المرور' : 'Confirmer le mot de passe'}
              <input
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={8}
                dir="ltr"
                className="mt-1 w-full border border-slate-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-[#1E40AF]"
              />
            </label>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 bg-[#1E40AF] text-white text-sm font-medium rounded-md hover:bg-[#1E3A8A] disabled:opacity-50 transition-colors"
          >
            {busy
              ? ar
                ? 'جارٍ التحقق…'
                : 'Vérification…'
              : isSetup
                ? ar
                  ? 'حفظ كلمة المرور والدخول'
                  : 'Créer l’accès et entrer'
                : ar
                  ? 'دخول'
                  : 'Se connecter'}
          </button>

          <p className="text-[11px] text-slate-500 leading-snug pt-1">
            {ar
              ? 'يُحتفظ بالجلسة مؤقتًا في الذاكرة فقط وتنتهي عند إغلاق الصفحة أو تسجيل الخروج.'
              : 'La session est conservée uniquement en mémoire (aucun jeton stocké dans le navigateur) et vérifiée côté serveur à chaque requête.'}
          </p>
        </form>
      </div>
    </div>
  );
}
