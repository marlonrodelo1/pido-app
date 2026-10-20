import UIKit
import Capacitor
import FirebaseCore
import FirebaseMessaging

// Ciclo de vida UIScene (20-10-2026): compilada con Xcode 27 (SDK de iOS 27),
// una app que no adopta escenas muere al abrirse en iOS 27: pantalla negra y se
// cierra en menos de medio segundo, siempre, aunque se reinstale. En iOS 26
// arranca igual, por eso no se ve hasta que alguien actualiza el iPhone. Le paso
// a Gonper Socio con la 1.5.0; la receta es la misma (gonper-socio, commit c92f14f).
//
// Tres piezas, y las tres hacen falta:
//   - configurationForConnecting (aqui abajo): la escena principal la lleva
//     SceneDelegate, con la ventana del Main.storyboard (CAPBridgeViewController).
//   - la clase SceneDelegate, al final de ESTE archivo a proposito: ya esta en el
//     target App, asi que no hay que tocar project.pbxproj.
//   - UIApplicationSceneManifest en el Info.plist.
// Funciona con @capacitor/ios 8.3.x (que no trae SceneDelegateProxy).

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, MessagingDelegate {

    // Con escenas UIKit ya no la rellena: la ventana es de SceneDelegate, que la
    // copia aqui al conectarse (el plugin SplashScreen la busca en este sitio).
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 1. Configurar Firebase
        if FirebaseApp.app() == nil {
            FirebaseApp.configure()
            sendDebugLog(event: "ios_firebase_configured")
        }

        // 2. Suscribir MessagingDelegate para recibir el FCM token
        Messaging.messaging().delegate = self

        return true
    }

    // La escena principal la lleva SceneDelegate. Cualquier otro rol (pantalla
    // externa, AirPlay) se devuelve SIN delegado: asi iOS duplica la pantalla en
    // vez de arrancar una segunda copia de la web (ionic-team/capacitor#8648).
    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        guard connectingSceneSession.role == .windowApplication else {
            return config
        }
        config.delegateClass = SceneDelegate.self
        // UIKit la rellena desde UISceneStoryboardFile del Info.plist. Si no lo
        // hiciera, sin storyboard no habria ventana: pantalla negra.
        if config.storyboard == nil {
            config.storyboard = UIStoryboard(name: "Main", bundle: nil)
        }
        return config
    }

    // applicationDidBecomeActive / WillResignActive / DidEnterBackground /
    // WillEnterForeground ya no se llaman con escenas (estaban vacios). El plugin
    // App escucha las NOTIFICACIONES de UIApplication, que iOS sigue publicando,
    // y de ahi salen appStateChange, pause y resume.

    // Con escenas iOS tampoco llama a estos dos: los enlaces llegan a
    // SceneDelegate. Se quedan por si algun build saliera sin el manifiesto.
    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

    // APNs token → asignarlo a Firebase Messaging + notificar a Capacitor.
    // Sigue aqui con escenas: los avisos remotos son de la app, no de la escena.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Messaging.messaging().apnsToken = deviceToken
        sendDebugLog(event: "ios_apns_token_received")
        NotificationCenter.default.post(name: Notification.Name("capacitorDidRegisterForRemoteNotifications"), object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        sendDebugLog(event: "ios_apns_register_failed", extra: error.localizedDescription)
        NotificationCenter.default.post(name: Notification.Name("capacitorDidFailToRegisterForRemoteNotifications"), object: error)
    }

    // FCM token recibido → guardarlo en Supabase push_subscriptions (sin user_id).
    // El JS luego hace UPDATE enlazando user_id cuando el usuario se loguea.
    public func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        guard let token = fcmToken, !token.isEmpty else {
            sendDebugLog(event: "ios_fcm_token_empty")
            return
        }
        sendDebugLog(event: "ios_fcm_token_received", extra: String(token.prefix(24)))
        saveFcmTokenToSupabase(fcmToken: token)
    }

    private func saveFcmTokenToSupabase(fcmToken: String) {
        // Plain INSERT (sin on_conflict). Si ya existe la fila devuelve 409 (unique
        // violation) — no es un error real, solo significa que el token ya esta
        // guardado. Evitamos on_conflict porque requiere UPDATE policy.
        guard let url = URL(string: "https://rmrbxrabngdmpgpfmjbo.supabase.co/rest/v1/push_subscriptions") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.addValue("application/json", forHTTPHeaderField: "Content-Type")
        req.addValue(anonKey, forHTTPHeaderField: "apikey")
        req.addValue("Bearer \(anonKey)", forHTTPHeaderField: "Authorization")
        let body: [String: Any] = [
            "endpoint": "fcm:\(fcmToken)",
            "p256dh": "",
            "auth": "",
            "fcm_token": fcmToken,
            "user_type": "cliente"
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req) { _, resp, err in
            if let err = err {
                self.sendDebugLog(event: "ios_fcm_save_error", extra: err.localizedDescription)
            } else if let http = resp as? HTTPURLResponse {
                self.sendDebugLog(event: "ios_fcm_saved", extra: "status=\(http.statusCode)")
            }
        }.resume()
    }

    private let anonKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJtcmJ4cmFibmdkbXBncGZtamJvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwMzAyNTksImV4cCI6MjA4OTYwNjI1OX0.Aj2VoA6XWcokJDJdhBwfNXnLCUEOlQfTdB0std1SNWE"

    private func sendDebugLog(event: String, extra: String? = nil) {
        guard let url = URL(string: "https://rmrbxrabngdmpgpfmjbo.supabase.co/rest/v1/push_debug_logs") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.addValue("application/json", forHTTPHeaderField: "Content-Type")
        req.addValue(anonKey, forHTTPHeaderField: "apikey")
        req.addValue("Bearer \(anonKey)", forHTTPHeaderField: "Authorization")
        var body: [String: Any] = ["platform": "ios", "event": event]
        if let extra = extra { body["details"] = extra }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: req).resume()
    }
}

/// Delegado de la escena principal.
///
/// La ventana NO se crea aqui: el Info.plist (UISceneStoryboardFile = Main) hace
/// que UIKit la cree con el CAPBridgeViewController del storyboard, igual que
/// antes. Este delegado solo reenvia a Capacitor los enlaces, que con escenas
/// llegan aqui y no al AppDelegate:
///   - la vuelta del login con Google (co.median.ios.bnlkxpx://login), que
///     dispara appUrlOpen y cierra el navegador de la app;
///   - los enlaces de restaurante (com.pidoo.app://r/<slug>) de /abrir/<slug>;
///   - Universal Links, si algun dia se activan (hoy no hay associated-domains).
///
/// Se reenvia por ApplicationDelegateProxy, que existe en todo Capacitor 8:
/// publica las mismas notificaciones que antes y rellena lastURL
/// (App.getLaunchUrl).
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    // UIKit la rellena con la ventana del storyboard. Sin esta propiedad no la
    // retiene nadie y la pantalla se queda negra.
    var window: UIWindow?

    private var urlsDeArranque: Set<UIOpenURLContext> = []
    private var actividadesDeArranque: Set<NSUserActivity> = []

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard session.role == .windowApplication else { return }

        // El plugin SplashScreen busca la ventana en el AppDelegate: si la
        // encuentra nil cae a connectedScenes.first, que es un Set sin orden.
        (UIApplication.shared.delegate as? AppDelegate)?.window = window

        // Arranque en FRIO desde un enlace: llega aqui, pero los plugins de
        // Capacitor todavia no estan cargados (el puente nace al cargarse la
        // vista). Si se avisara ya, appUrlOpen se perderia. Se entrega en el
        // primer viewDidAppear del CAPBridgeViewController, que es lo mismo que
        // hace Capacitor 8.5.
        urlsDeArranque = connectionOptions.urlContexts
        actividadesDeArranque = connectionOptions.userActivities
        if !urlsDeArranque.isEmpty || !actividadesDeArranque.isEmpty {
            NotificationCenter.default.addObserver(self,
                                                   selector: #selector(entregarEnlacesDeArranque),
                                                   name: .capacitorViewDidAppear,
                                                   object: nil)
        }
    }

    // App abierta o en segundo plano: esquema propio.
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        abrir(URLContexts)
    }

    // App abierta o en segundo plano: Universal Link.
    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        continuar(userActivity)
    }

    @objc private func entregarEnlacesDeArranque() {
        NotificationCenter.default.removeObserver(self, name: .capacitorViewDidAppear, object: nil)
        let urls = urlsDeArranque
        let actividades = actividadesDeArranque
        urlsDeArranque = []
        actividadesDeArranque = []
        abrir(urls)
        actividades.forEach { continuar($0) }
    }

    private func abrir(_ contextos: Set<UIOpenURLContext>) {
        for contexto in contextos {
            var opciones: [UIApplication.OpenURLOptionsKey: Any] = [:]
            if let origen = contexto.options.sourceApplication {
                opciones[.sourceApplication] = origen
            }
            if let anotacion = contexto.options.annotation {
                opciones[.annotation] = anotacion
            }
            opciones[.openInPlace] = contexto.options.openInPlace
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared,
                                                            open: contexto.url,
                                                            options: opciones)
        }
    }

    private func continuar(_ actividad: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared,
                                                        continue: actividad,
                                                        restorationHandler: { _ in })
    }
}
