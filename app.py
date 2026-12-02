"""
MyLib - Backend Server
Local Windows PDF E-Book Library Application
Provides REST API, PDF Byte-Range streaming, SQLite storage, and web UI.
"""

import os
import sys
import time
import json
import uuid
import re
import mimetypes
mimetypes.add_type('image/svg+xml', '.svg')
mimetypes.add_type('image/x-icon', '.ico')
import sqlite3
import threading
import webbrowser
import subprocess
from pathlib import Path
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, unquote
import pypdf

# Directory paths
BASE_DIR = Path(__file__).resolve().parent
STORAGE_DIR = BASE_DIR / "storage"
EBOOKS_DIR = STORAGE_DIR / "ebooks"
COVERS_DIR = STORAGE_DIR / "covers"
DB_PATH = STORAGE_DIR / "database.db"
STATIC_DIR = BASE_DIR / "static"

for d in [STORAGE_DIR, EBOOKS_DIR, COVERS_DIR, STATIC_DIR]:
    d.mkdir(parents=True, exist_ok=True)


# Database Setup
def get_db():
    conn = sqlite3.connect(DB_PATH, timeout=20.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    conn = get_db()
    cursor = conn.cursor()

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        author TEXT DEFAULT 'Unknown Author',
        description TEXT DEFAULT '',
        file_path TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        total_pages INTEGER DEFAULT 1,
        current_page INTEGER DEFAULT 1,
        is_finished INTEGER DEFAULT 0,
        is_favorite INTEGER DEFAULT 0,
        cover_image TEXT DEFAULT '',
        cover_color TEXT DEFAULT '#3b82f6',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        last_read_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS collections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        description TEXT DEFAULT '',
        color TEXT DEFAULT '#6366f1',
        icon TEXT DEFAULT 'bookmark',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS book_collections (
        book_id INTEGER NOT NULL,
        collection_id INTEGER NOT NULL,
        PRIMARY KEY (book_id, collection_id),
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
        FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER NOT NULL,
        page_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        note TEXT DEFAULT '',
        color TEXT DEFAULT '#f59e0b',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER NOT NULL,
        page_number INTEGER,
        title TEXT DEFAULT '',
        content TEXT NOT NULL,
        tag TEXT DEFAULT 'Note',
        color TEXT DEFAULT '#fef08a',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS highlights (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id INTEGER NOT NULL,
        page_number INTEGER NOT NULL,
        text_content TEXT NOT NULL,
        color TEXT DEFAULT '#fef08a',
        note TEXT DEFAULT '',
        position_data TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
    )
    """)

    try:
        cursor.execute("ALTER TABLE highlights ADD COLUMN position_data TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass

    # Seed default collections if empty
    cursor.execute("SELECT COUNT(*) FROM collections")
    if cursor.fetchone()[0] == 0:
        default_collections = [
            ("Programming & IT", "Software engineering, coding, and technology books", "#3b82f6", "code"),
            ("Business & Finance", "Strategy, investing, and economics", "#10b981", "trending-up"),
            ("Personal Growth", "Productivity, habits, and psychology", "#8b5cf6", "sparkles"),
            ("Science & Research", "Papers, textbooks, and academic references", "#f59e0b", "graduation-cap"),
            ("Literature & Fiction", "Novels, essays, and classic works", "#ec4899", "book-open")
        ]
        cursor.executemany(
            "INSERT INTO collections (name, description, color, icon) VALUES (?, ?, ?, ?)",
            default_collections
        )

    conn.commit()
    conn.close()


# PDF and Color Helpers
PALETTE = [
    "#2563eb", "#4f46e5", "#7c3aed", "#9333ea", "#c026d3",
    "#db2777", "#e11d48", "#ea580c", "#d97706", "#059669",
    "#0d9488", "#0891b2", "#1d4ed8", "#475569"
]


def get_color_for_string(s):
    h = sum(ord(c) for c in s) if s else 0
    return PALETTE[h % len(PALETTE)]


def format_clean_title(filename):
    stem = Path(filename).stem
    title = re.sub(r'[_\-]+', ' ', stem)
    title = re.sub(r'\s+', ' ', title).strip()
    return title.title()


def extract_pdf_info(pdf_path):
    title = None
    author = None
    total_pages = 1
    cover_image_rel = ""

    try:
        reader = pypdf.PdfReader(str(pdf_path))
        total_pages = max(1, len(reader.pages))

        if reader.metadata:
            if reader.metadata.title:
                t = str(reader.metadata.title).strip()
                if t and len(t) > 2 and not t.lower().endswith('.pdf'):
                    title = t
            if reader.metadata.author:
                a = str(reader.metadata.author).strip()
                if a and len(a) > 1:
                    author = a

        if len(reader.pages) > 0:
            first_page = reader.pages[0]
            if hasattr(first_page, 'images') and len(first_page.images) > 0:
                img = first_page.images[0]
                img_ext = Path(img.name).suffix.lower() if Path(img.name).suffix else '.jpg'
                if img_ext not in ['.jpg', '.jpeg', '.png', '.webp']:
                    img_ext = '.jpg'
                cover_name = f"cover_{uuid.uuid4().hex[:12]}{img_ext}"
                cover_dest = COVERS_DIR / cover_name
                with open(cover_dest, 'wb') as cf:
                    cf.write(img.data)
                cover_image_rel = f"/storage/covers/{cover_name}"
    except Exception as e:
        print(f"[!] Warning reading PDF info for {pdf_path}: {e}")

    return {
        "title": title,
        "author": author or "Unknown Author",
        "total_pages": total_pages,
        "cover_image": cover_image_rel
    }


# Multipart parser
def parse_multipart_data(body_bytes, boundary_str):
    parts = {}
    delimiter = ('--' + boundary_str).encode('latin-1')
    raw_parts = body_bytes.split(delimiter)
    for p in raw_parts:
        if not p or p.strip() == b'--':
            continue
        header_end = p.find(b'\r\n\r\n')
        if header_end == -1:
            continue
        headers_raw = p[:header_end].decode('utf-8', errors='ignore')
        content = p[header_end + 4:]
        if content.endswith(b'\r\n'):
            content = content[:-2]

        name = None
        filename = None
        for line in headers_raw.split('\r\n'):
            if 'Content-Disposition:' in line:
                name_match = re.search(r'name="([^"]+)"', line)
                file_match = re.search(r'filename="([^"]+)"', line)
                if name_match:
                    name = name_match.group(1)
                if file_match:
                    filename = file_match.group(1)
        if name:
            if filename:
                parts[name] = {'filename': filename, 'data': content}
            else:
                parts[name] = content.decode('utf-8', errors='ignore')
    return parts


# HTTP Request Handler
class MyLibHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        if self.path.startswith('/static') or self.path.startswith('/storage/covers'):
            return
        super().log_message(format, *args)

    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self):
        try:
            content_length = int(self.headers.get('Content-Length', 0))
            if content_length <= 0:
                return {}
            raw = self.rfile.read(content_length)
            return json.loads(raw.decode('utf-8'))
        except (ValueError, UnicodeDecodeError):
            self.send_json({"success": False, "error": "Invalid JSON payload"}, status=400)
            return None

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Range')
        self.end_headers()

    def do_GET(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path
        query = parse_qs(parsed_url.query)

        # Static / index
        if path == '/' or path == '/index.html':
            self.serve_file(STATIC_DIR / 'index.html', 'text/html')
            return
        elif path == '/favicon.ico':
            ico_path = STATIC_DIR / 'img' / 'mylib-logo.ico'
            svg_path = STATIC_DIR / 'img' / 'mylib-logo.svg'
            if ico_path.exists() and ico_path.is_file():
                self.serve_file(ico_path, 'image/x-icon')
            elif svg_path.exists() and svg_path.is_file():
                self.serve_file(svg_path, 'image/svg+xml')
            else:
                self.send_response(204)
                self.end_headers()
            return
        elif path.startswith('/static/'):
            rel_path = path[len('/static/'):]
            self.serve_static_file(STATIC_DIR, rel_path)
            return
        elif path.startswith('/storage/covers/'):
            rel_path = path[len('/storage/covers/'):]
            self.serve_static_file(COVERS_DIR, rel_path)
            return

        # API: Books
        if path == '/api/books':
            self.handle_get_books(query)
            return
        elif re.match(r'^/api/books/\d+$', path):
            book_id = int(path.split('/')[-1])
            self.handle_get_single_book(book_id)
            return
        elif re.match(r'^/api/books/\d+/pdf$', path):
            book_id = int(path.split('/')[3])
            self.handle_stream_pdf(book_id)
            return
        elif re.match(r'^/api/books/\d+/bookmarks$', path):
            book_id = int(path.split('/')[3])
            self.handle_get_bookmarks(book_id)
            return
        elif re.match(r'^/api/books/\d+/notes$', path):
            book_id = int(path.split('/')[3])
            self.handle_get_book_notes(book_id, query)
            return
        elif re.match(r'^/api/books/\d+/highlights$', path):
            book_id = int(path.split('/')[3])
            self.handle_get_highlights(book_id)
            return
        elif path == '/api/highlights':
            self.handle_get_all_highlights(query)
            return
        elif path == '/api/annotations':
            self.handle_get_all_annotations(query)
            return
        elif path == '/api/collections':
            self.handle_get_collections()
            return
        elif path == '/api/open_folder':
            self.handle_open_folder(query)
            return
        elif path == '/api/notes':
            self.handle_get_all_notes(query)
            return
        elif path == '/api/stats':
            self.handle_get_stats()
            return

        self.send_error(404, "Page not found")

    def do_POST(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path

        if path == '/api/books/upload':
            self.handle_upload_book()
            return
        elif re.match(r'^/api/books/\d+/open_external$', path):
            book_id = int(path.split('/')[3])
            self.handle_open_external(book_id)
            return
        elif path == '/api/collections':
            self.handle_create_collection()
            return
        elif re.match(r'^/api/books/\d+/bookmarks$', path):
            book_id = int(path.split('/')[3])
            self.handle_add_bookmark(book_id)
            return
        elif re.match(r'^/api/books/\d+/notes$', path):
            book_id = int(path.split('/')[3])
            self.handle_add_note(book_id)
            return
        elif re.match(r'^/api/books/\d+/highlights$', path):
            book_id = int(path.split('/')[3])
            self.handle_add_highlight(book_id)
            return

        self.send_error(404, "Endpoint not found")

    def do_PUT(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path

        if re.match(r'^/api/books/\d+$', path):
            book_id = int(path.split('/')[-1])
            self.handle_update_book(book_id)
            return
        elif re.match(r'^/api/collections/\d+$', path):
            cid = int(path.split('/')[-1])
            self.handle_update_collection(cid)
            return
        elif re.match(r'^/api/notes/\d+$', path):
            nid = int(path.split('/')[-1])
            self.handle_update_note(nid)
            return
        elif re.match(r'^/api/highlights/\d+$', path):
            hid = int(path.split('/')[-1])
            self.handle_update_highlight(hid)
            return

        self.send_error(404, "Endpoint not found")

    def do_DELETE(self):
        parsed_url = urlparse(self.path)
        path = parsed_url.path

        if re.match(r'^/api/books/\d+$', path):
            book_id = int(path.split('/')[-1])
            self.handle_delete_book(book_id)
            return
        elif re.match(r'^/api/collections/\d+$', path):
            cid = int(path.split('/')[-1])
            self.handle_delete_collection(cid)
            return
        elif re.match(r'^/api/bookmarks/\d+$', path):
            bid = int(path.split('/')[-1])
            self.handle_delete_bookmark(bid)
            return
        elif re.match(r'^/api/notes/\d+$', path):
            nid = int(path.split('/')[-1])
            self.handle_delete_note(nid)
            return
        elif re.match(r'^/api/highlights/\d+$', path):
            hid = int(path.split('/')[-1])
            self.handle_delete_highlight(hid)
            return

        self.send_error(404, "Endpoint not found")

    # Static File Server
    def serve_static_file(self, base_dir, rel_path):
        base_resolved = base_dir.resolve()
        clean_rel = unquote(rel_path).lstrip('/\\')
        target = (base_resolved / clean_rel).resolve()
        if not target.is_relative_to(base_resolved):
            self.send_error(403, "Access denied")
            return
        if not target.exists() or not target.is_file():
            self.send_error(404, "File not found")
            return
        mime_type, _ = mimetypes.guess_type(str(target))
        self.serve_file(target, mime_type or 'application/octet-stream')

    def serve_file(self, file_path, content_type):
        try:
            with open(file_path, 'rb') as f:
                content = f.read()
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(content)))
            self.send_header('Cache-Control', 'no-cache')
            self.end_headers()
            self.wfile.write(content)
        except Exception as e:
            self.send_error(500, f"Error reading file: {e}")

    # Books API Handlers
    def handle_get_books(self, query):
        q = query.get('q', [''])[0].strip().lower()
        collection_id = query.get('collection_id', [None])[0]
        status = query.get('status', ['all'])[0]
        sort = query.get('sort', ['recent'])[0]

        sql = """
        SELECT b.*,
               (SELECT COUNT(*) FROM bookmarks bm WHERE bm.book_id = b.id) as bookmarks_count,
               (SELECT COUNT(*) FROM notes n WHERE n.book_id = b.id) as notes_count,
               (SELECT COUNT(*) FROM highlights hl WHERE hl.book_id = b.id) as highlights_count
        FROM books b
        """
        conditions = []
        params = []

        if q:
            conditions.append("(LOWER(b.title) LIKE ? OR LOWER(b.author) LIKE ? OR LOWER(b.description) LIKE ?)")
            sp = f"%{q}%"
            params.extend([sp, sp, sp])

        if collection_id and collection_id.isdigit():
            conditions.append("b.id IN (SELECT book_id FROM book_collections WHERE collection_id = ?)")
            params.append(int(collection_id))

        if status == "reading":
            conditions.append("b.current_page > 1 AND b.is_finished = 0")
        elif status == "unread":
            conditions.append("b.current_page = 1 AND b.is_finished = 0")
        elif status == "finished":
            conditions.append("b.is_finished = 1")
        elif status == "favorite":
            conditions.append("b.is_favorite = 1")

        if conditions:
            sql += " WHERE " + " AND ".join(conditions)

        if sort == "recent":
            sql += " ORDER BY b.created_at DESC, b.id DESC"
        elif sort == "oldest":
            sql += " ORDER BY b.created_at ASC, b.id ASC"
        elif sort == "last_read":
            sql += " ORDER BY b.last_read_at DESC, b.id DESC"
        elif sort == "title":
            sql += " ORDER BY b.title COLLATE NOCASE ASC, b.id ASC"
        elif sort == "title_desc":
            sql += " ORDER BY b.title COLLATE NOCASE DESC, b.id DESC"
        elif sort == "progress":
            sql += " ORDER BY (CAST(b.current_page AS FLOAT) / MAX(b.total_pages, 1)) DESC, b.id DESC"
        else:
            sql += " ORDER BY b.created_at DESC, b.id DESC"

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute(sql, params)
        rows = cursor.fetchall()

        cursor.execute("""
        SELECT bc.book_id, c.id, c.name, c.color
        FROM book_collections bc
        JOIN collections c ON bc.collection_id = c.id
        ORDER BY c.name COLLATE NOCASE ASC
        """)
        collections_by_book = {}
        for cr in cursor.fetchall():
            collections_by_book.setdefault(cr["book_id"], []).append({
                "id": cr["id"],
                "name": cr["name"],
                "color": cr["color"]
            })

        books = []
        for r in rows:
            b = dict(r)
            b["collections"] = collections_by_book.get(b["id"], [])
            total = max(1, b.get("total_pages", 1))
            curr = b.get("current_page", 1)
            b["progress_percent"] = round((curr / total) * 100, 1)
            books.append(b)

        conn.close()
        self.send_json({"success": True, "books": books, "total": len(books)})

    def handle_get_single_book(self, book_id):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM books WHERE id = ?", (book_id,))
        row = cursor.fetchone()
        if not row:
            conn.close()
            self.send_json({"success": False, "error": "Book not found"}, status=404)
            return

        book = dict(row)

        cursor.execute("""
        SELECT c.* FROM collections c
        JOIN book_collections bc ON c.id = bc.collection_id
        WHERE bc.book_id = ?
        """, (book_id,))
        book["collections"] = [dict(c) for c in cursor.fetchall()]

        cursor.execute("SELECT * FROM bookmarks WHERE book_id = ? ORDER BY page_number ASC", (book_id,))
        book["bookmarks"] = [dict(b) for b in cursor.fetchall()]

        cursor.execute("SELECT * FROM notes WHERE book_id = ? ORDER BY COALESCE(page_number, 999999) ASC, created_at DESC", (book_id,))
        book["notes"] = [dict(n) for n in cursor.fetchall()]

        cursor.execute("SELECT * FROM highlights WHERE book_id = ? ORDER BY page_number ASC, created_at DESC", (book_id,))
        book["highlights"] = [dict(h) for h in cursor.fetchall()]

        total = max(1, book.get("total_pages", 1))
        curr = book.get("current_page", 1)
        book["progress_percent"] = round((curr / total) * 100, 1)

        conn.close()
        self.send_json({"success": True, "book": book})

    def handle_upload_book(self):
        content_type = self.headers.get('Content-Type', '')
        if 'multipart/form-data' not in content_type:
            self.send_json({"success": False, "error": "Data must use multipart/form-data"}, status=400)
            return

        match = re.search(r'boundary=([^\s;]+)', content_type)
        if not match:
            self.send_json({"success": False, "error": "Multipart boundary not found"}, status=400)
            return

        boundary = match.group(1).strip('"')
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length)

        parts = parse_multipart_data(body, boundary)
        file_part = parts.get('file')
        if not file_part or not file_part.get('data'):
            self.send_json({"success": False, "error": "PDF file is required"}, status=400)
            return

        filename = file_part.get('filename', 'ebook.pdf')
        if not filename.lower().endswith('.pdf'):
            self.send_json({"success": False, "error": "Only .pdf files are supported"}, status=400)
            return

        file_bytes = file_part['data']
        file_size = len(file_bytes)

        safe_filename = re.sub(r'[^a-zA-Z0-9_\-\. ]', '_', filename)
        file_uuid = uuid.uuid4().hex[:10]
        stored_filename = f"{file_uuid}_{safe_filename}"
        saved_path = EBOOKS_DIR / stored_filename

        with open(saved_path, 'wb') as f:
            f.write(file_bytes)

        pdf_info = extract_pdf_info(saved_path)
        custom_title = parts.get('title', '').strip()
        custom_author = parts.get('author', '').strip()
        title = custom_title if custom_title else (pdf_info["title"] or format_clean_title(filename))
        author = custom_author if custom_author else pdf_info["author"]
        total_pages = pdf_info["total_pages"]
        cover_image = pdf_info["cover_image"]
        cover_color = get_color_for_string(title)

        collection_ids = []
        colls_raw = parts.get('collections', '')
        if colls_raw:
            try:
                collection_ids = json.loads(colls_raw)
            except Exception:
                if colls_raw.isdigit():
                    collection_ids = [int(colls_raw)]

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("""
        INSERT INTO books (title, author, file_path, file_name, file_size, total_pages, current_page, cover_image, cover_color)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
        """, (title, author, str(saved_path.resolve()), safe_filename, file_size, total_pages, cover_image, cover_color))
        book_id = cursor.lastrowid

        if collection_ids:
            for cid in collection_ids:
                try:
                    cursor.execute("INSERT OR IGNORE INTO book_collections (book_id, collection_id) VALUES (?, ?)", (book_id, int(cid)))
                except Exception:
                    pass

        conn.commit()
        conn.close()

        self.send_json({
            "success": True,
            "message": f"'{title}' added to MyLib successfully!",
            "book_id": book_id
        })

    def handle_update_book(self, book_id):
        data = self.read_json_body()
        if data is None:
            return

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM books WHERE id = ?", (book_id,))
        book = cursor.fetchone()
        if not book:
            conn.close()
            self.send_json({"success": False, "error": "Book not found"}, status=404)
            return

        updates = []
        params = []

        if "title" in data:
            new_title = str(data["title"]).strip()
            if not new_title:
                conn.close()
                self.send_json({"success": False, "error": "Book title cannot be empty"}, status=400)
                return
            updates.append("title = ?")
            params.append(new_title)
        if "author" in data:
            updates.append("author = ?")
            params.append(str(data["author"]).strip())
        if "description" in data:
            updates.append("description = ?")
            params.append(str(data["description"]).strip())

        effective_total = book["total_pages"]
        if "total_pages" in data and data["total_pages"] is not None:
            effective_total = max(1, int(data["total_pages"]))
            updates.append("total_pages = ?")
            params.append(effective_total)

        auto_finished = False
        if "current_page" in data:
            curr = max(1, min(int(data["current_page"]), max(1, effective_total)))
            updates.append("current_page = ?")
            params.append(curr)
            updates.append("last_read_at = CURRENT_TIMESTAMP")
            if "is_finished" not in data and effective_total > 1 and curr >= effective_total and book["current_page"] < effective_total:
                auto_finished = True

        if "is_finished" in data:
            updates.append("is_finished = ?")
            params.append(1 if data["is_finished"] else 0)
        elif auto_finished:
            updates.append("is_finished = 1")

        if "is_favorite" in data:
            updates.append("is_favorite = ?")
            params.append(1 if data["is_favorite"] else 0)
        if "cover_color" in data:
            updates.append("cover_color = ?")
            params.append(data["cover_color"])

        if updates:
            query = f"UPDATE books SET {', '.join(updates)} WHERE id = ?"
            params.append(book_id)
            cursor.execute(query, params)

        if "collection_ids" in data:
            cursor.execute("DELETE FROM book_collections WHERE book_id = ?", (book_id,))
            for cid in data["collection_ids"]:
                cursor.execute("INSERT OR IGNORE INTO book_collections (book_id, collection_id) VALUES (?, ?)", (book_id, int(cid)))

        conn.commit()
        conn.close()

        self.send_json({"success": True, "message": "Book details updated"})

    def handle_delete_book(self, book_id):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT file_path, cover_image FROM books WHERE id = ?", (book_id,))
        row = cursor.fetchone()
        if not row:
            conn.close()
            self.send_json({"success": False, "error": "Book not found"}, status=404)
            return

        file_path = row["file_path"]
        cover_image = row["cover_image"]

        cursor.execute("DELETE FROM books WHERE id = ?", (book_id,))
        conn.commit()
        conn.close()

        try:
            if file_path and os.path.exists(file_path):
                os.remove(file_path)
        except Exception as e:
            print(f"[!] Error deleting file: {e}")

        try:
            if cover_image and cover_image.startswith("/storage/covers/"):
                cov = BASE_DIR / cover_image.lstrip("/")
                if cov.exists():
                    cov.unlink()
        except Exception as e:
            print(f"[!] Error deleting cover: {e}")

        self.send_json({"success": True, "message": "Book deleted"})

    # Streaming PDF with HTTP Byte-Range Support
    def handle_stream_pdf(self, book_id):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT file_path, file_name FROM books WHERE id = ?", (book_id,))
        row = cursor.fetchone()
        conn.close()

        if not row or not os.path.exists(row["file_path"]):
            self.send_error(404, "PDF file not found on disk")
            return

        file_path = row["file_path"]
        file_size = os.path.getsize(file_path)
        range_header = self.headers.get("Range")

        if range_header:
            match = re.search(r'bytes=(\d+)-(\d*)', range_header)
            if match:
                start = int(match.group(1))
                end = int(match.group(2)) if match.group(2) else file_size - 1
                end = min(end, file_size - 1)
                if start >= file_size or end < start:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                chunk_len = end - start + 1

                self.send_response(206)
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                self.send_header("Content-Length", str(chunk_len))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Disposition", f'inline; filename="{row["file_name"]}"')
                self.end_headers()

                try:
                    with open(file_path, "rb") as f:
                        f.seek(start)
                        bytes_remaining = chunk_len
                        while bytes_remaining > 0:
                            chunk = f.read(min(bytes_remaining, 65536))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            bytes_remaining -= len(chunk)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    pass
                return

        # Regular Full File Delivery
        self.send_response(200)
        self.send_header("Content-Type", "application/pdf")
        self.send_header("Content-Length", str(file_size))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Disposition", f'inline; filename="{row["file_name"]}"')
        self.end_headers()

        try:
            with open(file_path, "rb") as f:
                while True:
                    chunk = f.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def handle_open_external(self, book_id):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT file_path FROM books WHERE id = ?", (book_id,))
        row = cursor.fetchone()
        conn.close()

        if not row or not os.path.exists(row["file_path"]):
            self.send_json({"success": False, "error": "PDF file not found"}, status=404)
            return

        try:
            os.startfile(row["file_path"])
            self.send_json({"success": True, "message": "Opening in default Windows app"})
        except Exception as e:
            self.send_json({"success": False, "error": str(e)}, status=500)

    # Collections API
    def handle_get_collections(self):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("""
        SELECT c.*, COUNT(bc.book_id) as book_count
        FROM collections c
        LEFT JOIN book_collections bc ON c.id = bc.collection_id
        GROUP BY c.id
        ORDER BY c.name COLLATE NOCASE ASC
        """)
        rows = cursor.fetchall()
        collections = [dict(r) for r in rows]
        conn.close()
        self.send_json({"success": True, "collections": collections})

    def handle_create_collection(self):
        data = self.read_json_body()
        if data is None:
            return
        name = data.get("name", "").strip()
        if not name:
            self.send_json({"success": False, "error": "Collection name cannot be empty"}, status=400)
            return

        desc = data.get("description", "").strip()
        color = data.get("color", "#6366f1")

        conn = get_db()
        cursor = conn.cursor()
        try:
            cursor.execute("INSERT INTO collections (name, description, color) VALUES (?, ?, ?)",
                           (name, desc, color))
            cid = cursor.lastrowid
            conn.commit()
            conn.close()
            self.send_json({"success": True, "id": cid, "message": f"Collection '{name}' created!"})
        except sqlite3.IntegrityError:
            conn.close()
            self.send_json({"success": False, "error": "A collection with this name already exists"}, status=400)

    def handle_update_collection(self, cid):
        data = self.read_json_body()
        if data is None:
            return
        name = data.get("name", "").strip()
        if not name:
            self.send_json({"success": False, "error": "Collection name cannot be empty"}, status=400)
            return

        desc = data.get("description", "").strip()
        color = data.get("color", "#6366f1")

        conn = get_db()
        cursor = conn.cursor()
        try:
            cursor.execute("UPDATE collections SET name = ?, description = ?, color = ? WHERE id = ?",
                           (name, desc, color, cid))
            conn.commit()
            conn.close()
            self.send_json({"success": True, "message": "Collection updated"})
        except sqlite3.IntegrityError:
            conn.close()
            self.send_json({"success": False, "error": "Collection name is already in use"}, status=400)

    def handle_delete_collection(self, cid):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT name FROM collections WHERE id = ?", (cid,))
        row = cursor.fetchone()
        name = row["name"] if row else "Collection"
        cursor.execute("DELETE FROM collections WHERE id = ?", (cid,))
        conn.commit()
        conn.close()
        self.send_json({
            "success": True,
            "message": f"Collection '{name}' removed. All PDF ebooks inside remain safely stored in your library."
        })

    def handle_open_folder(self, query):
        folder_type = query.get('type', ['ebooks'])[0]
        target_dir = EBOOKS_DIR if folder_type == 'ebooks' else STORAGE_DIR
        try:
            os.startfile(str(target_dir.resolve()))
            self.send_json({"success": True, "message": f"Opening {target_dir.name} folder in Windows Explorer"})
        except Exception as e:
            self.send_json({"success": False, "error": str(e)}, status=500)

    # Bookmarks API
    def handle_get_bookmarks(self, book_id):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM bookmarks WHERE book_id = ? ORDER BY page_number ASC", (book_id,))
        rows = cursor.fetchall()
        conn.close()
        self.send_json({"success": True, "bookmarks": [dict(r) for r in rows]})

    def handle_add_bookmark(self, book_id):
        data = self.read_json_body()
        if data is None:
            return
        page_number = int(data.get("page_number", 1))
        title = data.get("title", "").strip() or f"Bookmark Page {page_number}"
        note = data.get("note", "").strip()
        color = data.get("color", "#f59e0b")

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("""
        INSERT INTO bookmarks (book_id, page_number, title, note, color)
        VALUES (?, ?, ?, ?, ?)
        """, (book_id, page_number, title, note, color))
        bid = cursor.lastrowid
        cursor.execute("SELECT * FROM bookmarks WHERE id = ?", (bid,))
        row = cursor.fetchone()
        conn.commit()
        conn.close()

        bookmark_obj = dict(row) if row else {
            "id": bid,
            "book_id": book_id,
            "page_number": page_number,
            "title": title,
            "note": note,
            "color": color
        }

        self.send_json({
            "success": True,
            "id": bid,
            "message": f"Bookmark on page {page_number} saved!",
            "bookmark": bookmark_obj
        })

    def handle_delete_bookmark(self, bid):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM bookmarks WHERE id = ?", (bid,))
        conn.commit()
        conn.close()
        self.send_json({"success": True, "message": "Bookmark deleted"})

    # Notes API
    def handle_get_book_notes(self, book_id, query):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM notes WHERE book_id = ? ORDER BY COALESCE(page_number, 999999) ASC, created_at DESC", (book_id,))
        rows = cursor.fetchall()
        conn.close()
        self.send_json({"success": True, "notes": [dict(r) for r in rows]})

    def handle_get_all_notes(self, query):
        book_id = query.get('book_id', [None])[0]
        q = query.get('q', [''])[0].strip().lower()

        sql = """
        SELECT n.*, b.title as book_title, b.author as book_author, b.total_pages
        FROM notes n
        JOIN books b ON n.book_id = b.id
        """
        conditions = []
        params = []

        if book_id and book_id.isdigit():
            conditions.append("n.book_id = ?")
            params.append(int(book_id))

        if q:
            conditions.append("(LOWER(n.title) LIKE ? OR LOWER(n.content) LIKE ? OR LOWER(b.title) LIKE ?)")
            sp = f"%{q}%"
            params.extend([sp, sp, sp])

        if conditions:
            sql += " WHERE " + " AND ".join(conditions)

        sql += " ORDER BY n.updated_at DESC, n.created_at DESC"

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute(sql, params)
        rows = cursor.fetchall()
        conn.close()
        self.send_json({"success": True, "notes": [dict(r) for r in rows]})

    def handle_add_note(self, book_id):
        data = self.read_json_body()
        if data is None:
            return
        content = data.get("content", "").strip()
        if not content:
            self.send_json({"success": False, "error": "Note content cannot be empty"}, status=400)
            return

        page_number = data.get("page_number")
        if page_number is not None and str(page_number).strip():
            page_number = int(page_number)
        else:
            page_number = None

        title = data.get("title", "").strip()
        tag = data.get("tag", "Note").strip()
        color = data.get("color", "#fef08a")

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("""
        INSERT INTO notes (book_id, page_number, title, content, tag, color)
        VALUES (?, ?, ?, ?, ?, ?)
        """, (book_id, page_number, title, content, tag, color))
        nid = cursor.lastrowid
        cursor.execute("SELECT * FROM notes WHERE id = ?", (nid,))
        row = cursor.fetchone()
        conn.commit()
        conn.close()

        note_obj = dict(row) if row else {
            "id": nid,
            "book_id": book_id,
            "page_number": page_number,
            "title": title,
            "content": content,
            "tag": tag,
            "color": color
        }

        self.send_json({
            "success": True,
            "id": nid,
            "message": "Note saved!",
            "note": note_obj
        })

    def handle_update_note(self, nid):
        data = self.read_json_body()
        if data is None:
            return

        conn = get_db()
        cursor = conn.cursor()
        updates = ["updated_at = CURRENT_TIMESTAMP"]
        params = []

        if "title" in data:
            updates.append("title = ?")
            params.append(data["title"].strip())
        if "content" in data:
            updates.append("content = ?")
            params.append(data["content"].strip())
        if "tag" in data:
            updates.append("tag = ?")
            params.append(data["tag"].strip())
        if "color" in data:
            updates.append("color = ?")
            params.append(data["color"])
        if "page_number" in data:
            p = data["page_number"]
            updates.append("page_number = ?")
            params.append(int(p) if p else None)

        params.append(nid)
        cursor.execute(f"UPDATE notes SET {', '.join(updates)} WHERE id = ?", params)
        conn.commit()
        conn.close()

        self.send_json({"success": True, "message": "Note updated"})

    def handle_delete_note(self, nid):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM notes WHERE id = ?", (nid,))
        conn.commit()
        conn.close()
        self.send_json({"success": True, "message": "Note deleted"})

    # Highlights API
    def handle_get_highlights(self, book_id):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM highlights WHERE book_id = ? ORDER BY page_number ASC, created_at DESC", (book_id,))
        rows = cursor.fetchall()
        conn.close()
        self.send_json({"success": True, "highlights": [dict(r) for r in rows]})

    def handle_get_all_highlights(self, query):
        book_id = query.get('book_id', [None])[0]
        q = query.get('q', [''])[0].strip().lower()

        sql = """
        SELECT h.*, b.title as book_title, b.author as book_author, b.total_pages
        FROM highlights h
        JOIN books b ON h.book_id = b.id
        """
        conds = []
        params = []
        if book_id and book_id.isdigit():
            conds.append("h.book_id = ?")
            params.append(int(book_id))
        if q:
            conds.append("(LOWER(h.text_content) LIKE ? OR LOWER(h.note) LIKE ? OR LOWER(b.title) LIKE ?)")
            sp = f"%{q}%"
            params.extend([sp, sp, sp])
        if conds:
            sql += " WHERE " + " AND ".join(conds)
        sql += " ORDER BY h.created_at DESC"

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute(sql, params)
        rows = cursor.fetchall()
        conn.close()
        self.send_json({"success": True, "highlights": [dict(r) for r in rows]})

    def handle_add_highlight(self, book_id):
        data = self.read_json_body()
        if data is None:
            return
        text_content = data.get("text_content", "").strip()
        if not text_content:
            self.send_json({"success": False, "error": "Highlight text cannot be empty"}, status=400)
            return

        page_number = int(data.get("page_number", 1))
        color = data.get("color", "#fef08a")
        note = data.get("note", "").strip()
        position_data = data.get("position_data", "")
        if isinstance(position_data, (list, dict)):
            position_data = json.dumps(position_data)
        elif not isinstance(position_data, str):
            position_data = str(position_data or "")

        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("""
        INSERT INTO highlights (book_id, page_number, text_content, color, note, position_data)
        VALUES (?, ?, ?, ?, ?, ?)
        """, (book_id, page_number, text_content, color, note, position_data))
        hid = cursor.lastrowid
        cursor.execute("SELECT * FROM highlights WHERE id = ?", (hid,))
        row = cursor.fetchone()
        highlight_obj = dict(row) if row else {
            "id": hid,
            "book_id": book_id,
            "page_number": page_number,
            "text_content": text_content,
            "color": color,
            "note": note,
            "position_data": position_data
        }
        conn.commit()
        conn.close()

        self.send_json({
            "success": True,
            "id": hid,
            "message": "Highlight saved!",
            "highlight": highlight_obj
        })

    def handle_update_highlight(self, hid):
        data = self.read_json_body()
        if data is None:
            return
        conn = get_db()
        cursor = conn.cursor()
        updates = []
        params = []
        if "color" in data:
            updates.append("color = ?")
            params.append(data["color"])
        if "note" in data:
            updates.append("note = ?")
            params.append(data["note"].strip())
        if "position_data" in data:
            updates.append("position_data = ?")
            pdata = data["position_data"]
            if isinstance(pdata, (list, dict)):
                pdata = json.dumps(pdata)
            params.append(str(pdata or ""))
        if updates:
            params.append(hid)
            cursor.execute(f"UPDATE highlights SET {', '.join(updates)} WHERE id = ?", params)
            conn.commit()
        conn.close()
        self.send_json({"success": True, "message": "Highlight updated"})

    def handle_delete_highlight(self, hid):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM highlights WHERE id = ?", (hid,))
        conn.commit()
        conn.close()
        self.send_json({"success": True, "message": "Highlight deleted"})

    # Unified Annotations Hub (Highlights + Notes + Bookmarks)
    def handle_get_all_annotations(self, query):
        book_id = query.get('book_id', [None])[0]
        item_type = query.get('type', ['all'])[0]
        q = query.get('q', [''])[0].strip().lower()

        conn = get_db()
        cursor = conn.cursor()
        items = []

        if item_type in ['all', 'highlight']:
            sql_hl = """
            SELECT h.id, h.book_id, h.page_number, h.text_content as content, h.note as extra_text,
                   h.color, 'highlight' as type, h.position_data, h.created_at, b.title as book_title, b.author as book_author
            FROM highlights h
            JOIN books b ON h.book_id = b.id
            """
            conds = []
            params = []
            if book_id and book_id.isdigit():
                conds.append("h.book_id = ?")
                params.append(int(book_id))
            if q:
                conds.append("(LOWER(h.text_content) LIKE ? OR LOWER(h.note) LIKE ? OR LOWER(b.title) LIKE ?)")
                sp = f"%{q}%"
                params.extend([sp, sp, sp])
            if conds:
                sql_hl += " WHERE " + " AND ".join(conds)
            cursor.execute(sql_hl, params)
            items.extend([dict(r) for r in cursor.fetchall()])

        if item_type in ['all', 'note']:
            sql_n = """
            SELECT n.id, n.book_id, n.page_number, n.content, n.title as extra_text,
                   n.color, 'note' as type, n.tag, n.created_at, b.title as book_title, b.author as book_author
            FROM notes n
            JOIN books b ON n.book_id = b.id
            """
            conds = []
            params = []
            if book_id and book_id.isdigit():
                conds.append("n.book_id = ?")
                params.append(int(book_id))
            if q:
                conds.append("(LOWER(n.content) LIKE ? OR LOWER(n.title) LIKE ? OR LOWER(b.title) LIKE ?)")
                sp = f"%{q}%"
                params.extend([sp, sp, sp])
            if conds:
                sql_n += " WHERE " + " AND ".join(conds)
            cursor.execute(sql_n, params)
            items.extend([dict(r) for r in cursor.fetchall()])

        if item_type in ['all', 'bookmark']:
            sql_bm = """
            SELECT bm.id, bm.book_id, bm.page_number, bm.title as content, bm.note as extra_text,
                   bm.color, 'bookmark' as type, bm.created_at, b.title as book_title, b.author as book_author
            FROM bookmarks bm
            JOIN books b ON bm.book_id = b.id
            """
            conds = []
            params = []
            if book_id and book_id.isdigit():
                conds.append("bm.book_id = ?")
                params.append(int(book_id))
            if q:
                conds.append("(LOWER(bm.title) LIKE ? OR LOWER(bm.note) LIKE ? OR LOWER(b.title) LIKE ?)")
                sp = f"%{q}%"
                params.extend([sp, sp, sp])
            if conds:
                sql_bm += " WHERE " + " AND ".join(conds)
            cursor.execute(sql_bm, params)
            items.extend([dict(r) for r in cursor.fetchall()])

        conn.close()

        items.sort(key=lambda x: (x.get('created_at') or ''), reverse=True)

        self.send_json({
            "success": True,
            "annotations": items,
            "total": len(items)
        })

    # Overall Statistics
    def handle_get_stats(self):
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) FROM books")
        total_books = cursor.fetchone()[0]

        cursor.execute("SELECT COUNT(*) FROM books WHERE is_finished = 1")
        finished_books = cursor.fetchone()[0]

        cursor.execute("SELECT COUNT(*) FROM books WHERE current_page > 1 AND is_finished = 0")
        reading_books = cursor.fetchone()[0]

        cursor.execute("SELECT COUNT(*) FROM books WHERE is_favorite = 1")
        favorite_books = cursor.fetchone()[0]

        cursor.execute("SELECT SUM(current_page) FROM books")
        total_pages_read = cursor.fetchone()[0] or 0

        cursor.execute("SELECT COUNT(*) FROM collections")
        total_collections = cursor.fetchone()[0]

        cursor.execute("SELECT COUNT(*) FROM notes")
        total_notes = cursor.fetchone()[0]

        cursor.execute("SELECT COUNT(*) FROM bookmarks")
        total_bookmarks = cursor.fetchone()[0]

        cursor.execute("SELECT COUNT(*) FROM highlights")
        total_highlights = cursor.fetchone()[0]
        conn.close()

        self.send_json({
            "success": True,
            "stats": {
                "total_books": total_books,
                "finished_books": finished_books,
                "reading_books": reading_books,
                "favorite_books": favorite_books,
                "total_pages_read": total_pages_read,
                "total_collections": total_collections,
                "total_notes": total_notes,
                "total_bookmarks": total_bookmarks,
                "total_highlights": total_highlights
            }
        })


def launch_desktop_window(port):
    time.sleep(1.2)
    url = f"http://127.0.0.1:{port}"

    edge_paths = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"
    ]
    launched = False
    for ep in edge_paths:
        if os.path.exists(ep):
            try:
                subprocess.Popen([ep, f"--app={url}", "--window-size=1366,860", "--window-position=50,30"])
                launched = True
                break
            except Exception as e:
                print(f"[!] Edge launch info: {e}")

    if not launched:
        webbrowser.open(url)


def run_server(port=54321):
    init_db()

    server_address = ('127.0.0.1', port)
    httpd = ThreadingHTTPServer(server_address, MyLibHandler)

    print("=" * 65)
    print(" 📚 MyLib - Local Windows PDF Library")
    print(f" 🚀 App URL      : http://127.0.0.1:{port}")
    print(" 📂 Ebooks Dir   : storage/ebooks")
    print(" 💾 Database     : storage/database.db")
    print(" Press Ctrl+C in this window to shut down the server.")
    print("=" * 65)

    if os.environ.get("MYLIB_NO_BROWSER") != "1":
        threading.Thread(target=launch_desktop_window, args=(port,), daemon=True).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[!] Shutting down MyLib server...")
        httpd.server_close()


if __name__ == "__main__":
    p = 54321
    if len(sys.argv) > 1 and sys.argv[1].isdigit():
        p = int(sys.argv[1])
    run_server(p)
