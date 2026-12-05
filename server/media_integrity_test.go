package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"path/filepath"
	"strings"
	"testing"
)

func TestAudioUploadPreservesBytesAndRanges(t *testing.T) {
	t.Setenv("TURSO_DATABASE_URL", "")
	t.Setenv("TURSO_AUTH_TOKEN", "")
	t.Setenv("RENDER", "")
	oldDB, oldPath, oldSecret := db, cfgDBPath, cfgJWTSecret
	cfgDBPath = filepath.Join(t.TempDir(), "media.db")
	cfgJWTSecret = []byte("local audio integrity test signing key")
	initDB()
	initMedia()
	t.Cleanup(func() { db.Close(); db, cfgDBPath, cfgJWTSecret = oldDB, oldPath, oldSecret })
	// More than two storage chunks, including a FLAC marker and arbitrary bytes.
	original := make([]byte, mediaChunk*2+137)
	for i := range original {
		original[i] = byte(i * 31)
	}
	copy(original, []byte("fLaC"))
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="file"; filename="original.flac"`)
	header.Set("Content-Type", "audio/flac")
	part, err := writer.CreatePart(header)
	if err != nil {
		t.Fatal(err)
	}
	part.Write(original)
	writer.Close()
	request := httptest.NewRequest(http.MethodPost, "/upload", &body)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("Authorization", "Bearer "+makeToken("audio-test"))
	response := httptest.NewRecorder()
	uploadHandler(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("upload %d: %s", response.Code, response.Body.String())
	}
	var uploaded map[string]string
	if err := json.Unmarshal(response.Body.Bytes(), &uploaded); err != nil {
		t.Fatal(err)
	}
	get := httptest.NewRecorder()
	mediaHandler(get, httptest.NewRequest(http.MethodGet, uploaded["url"], nil))
	if get.Code != http.StatusOK || sha256.Sum256(get.Body.Bytes()) != sha256.Sum256(original) {
		t.Fatal("audio bytes changed during upload/download")
	}
	if !strings.Contains(get.Header().Get("Access-Control-Expose-Headers"), "Content-Range") {
		t.Fatal("range headers must be readable when extracting artwork across origins")
	}
	start, end := mediaChunk-20, mediaChunk+33
	ranged := httptest.NewRequest(http.MethodGet, uploaded["url"], nil)
	ranged.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, end))
	partial := httptest.NewRecorder()
	mediaHandler(partial, ranged)
	if partial.Code != http.StatusPartialContent || !bytes.Equal(partial.Body.Bytes(), original[start:end+1]) {
		t.Fatal("seeking across chunk boundaries changed the original bytes")
	}
	head := httptest.NewRecorder()
	mediaHandler(head, httptest.NewRequest(http.MethodHead, uploaded["url"], nil))
	if head.Code != http.StatusOK || head.Body.Len() != 0 || head.Header().Get("Content-Length") != fmt.Sprint(len(original)) {
		t.Fatal("HEAD must expose original size without downloading audio")
	}
}
