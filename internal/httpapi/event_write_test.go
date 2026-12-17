package httpapi

import (
	"errors"
	"io"
	"net/http/httptest"
	"testing"
)

type disconnectedWriter struct{ *httptest.ResponseRecorder }

func (disconnectedWriter) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }
func TestEventWriteFailures(t *testing.T) {
	w := httptest.NewRecorder()
	if err := writeEvent(w, "message", make(chan int)); err == nil || w.Body.Len() != 0 {
		t.Fatal("invalid event must fail before writing")
	}
	if err := writeEvent(disconnectedWriter{w}, "message", 42); !errors.Is(err, io.ErrClosedPipe) {
		t.Fatal(err)
	}
}
