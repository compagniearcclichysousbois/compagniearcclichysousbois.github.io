#!/usr/bin/env python3
"""
Aperçu local du site généré (docs/), qui se comporte comme GitHub Pages :

    python tools/serveur-local.py            ->  http://127.0.0.1:8000/
    python tools/serveur-local.py 8001       ->  autre port

Pourquoi pas « python -m http.server » ? Sous Windows avec Python 3.9, celui-ci sert les .webp en
« application/octet-stream » : un clic sur une photo la télécharge au lieu de l'afficher. Ce serveur déclare
les types (image/webp, text/javascript…) comme GitHub Pages, sert docs/404.html pour une adresse inconnue,
n'affiche jamais le contenu d'un dossier, n'écoute que sur cette machine (127.0.0.1) et ne garde aucun
fichier ouvert (un fichier verrouillé empêche le build suivant de remplacer docs/).
Aucune dépendance : Python 3 suffit. Arrêt : Ctrl+C.
"""
import http.server, os, socketserver, sys

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

RACINE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'docs')
TYPES = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
    '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
    '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.avif': 'image/avif',
    '.woff2': 'font/woff2', '.woff': 'font/woff', '.pdf': 'application/pdf',
}


class Gestionnaire(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=RACINE, **k)

    def guess_type(self, chemin):
        return TYPES.get(os.path.splitext(chemin)[1].lower(), 'application/octet-stream')

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def list_directory(self, chemin):          # pas de liste de fichiers (comme GitHub Pages)
        self.send_error(404)
        return None

    def send_error(self, code, message=None, explain=None):
        page = os.path.join(RACINE, '404.html')
        if code == 404 and os.path.isfile(page):
            with open(page, 'rb') as f:
                corps = f.read()
            self.send_response(404)
            self.send_header('Content-Type', TYPES['.html'])
            self.send_header('Content-Length', str(len(corps)))
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(corps)
            return
        super().send_error(code, message, explain)

    def log_message(self, fmt, *args):
        if len(args) > 1 and str(args[1]).startswith(('4', '5')):   # n'affiche que les erreurs
            super().log_message(fmt, *args)


class Serveur(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    if not os.path.isfile(os.path.join(RACINE, 'index.html')):
        sys.exit('docs/index.html introuvable : lancer d\'abord « node tools/build.js ».')
    with Serveur(('127.0.0.1', port), Gestionnaire) as s:
        print(f'Aperçu : http://127.0.0.1:{port}/   (dossier {RACINE}, Ctrl+C pour arrêter)')
        try:
            s.serve_forever()
        except KeyboardInterrupt:
            print('\nArrêt.')


if __name__ == '__main__':
    main()
