package whatsapp

import (
	"context"
	"errors"
	"os"
	"wisp/internal/store"
)

// ErrMediaRetryPending means WhatsApp has been asked for a fresh media path.
var ErrMediaRetryPending = errors.New("waiting for WhatsApp media retry")

type mediaFetchJob struct {
	done chan struct{}
	row  *store.MediaRow
	err  error
}

// Queue work rather than parking one goroutine per live message. Workers
// exit on an empty queue. The mutex also serializes enqueue with worker exit.
func (s *Service) scheduleMedia(run func()) {
	s.mediaFetchMu.Lock()
	defer s.mediaFetchMu.Unlock()
	s.mediaQueue = append(s.mediaQueue, run)
	if s.mediaWorkers < cap(s.mediaSlots) {
		s.mediaWorkers++
		go s.runMediaQueue()
	}
}

func (s *Service) runMediaQueue() {
	for {
		s.mediaFetchMu.Lock()
		if len(s.mediaQueue) == 0 {
			s.mediaWorkers--
			s.mediaQueue = nil
			s.mediaFetchMu.Unlock()
			return
		}
		run := s.mediaQueue[0]
		s.mediaQueue[0] = nil
		s.mediaQueue = s.mediaQueue[1:]
		s.mediaFetchMu.Unlock()
		run()
	}
}

func (s *Service) queueMedia(id string) *mediaFetchJob {
	job, leader := s.beginMediaFetch(id)
	if leader {
		s.scheduleMedia(func() {
			row, err := s.fetchMedia(id)
			s.finishMediaFetch(id, job, row, err)
		})
	}
	return job
}

func (s *Service) EnsureMedia(id string) error {
	_, err := s.EnsureMediaContext(context.Background(), id)
	return err
}

// Cancellation detaches only this waiter. Other requests may share the job.
func (s *Service) EnsureMediaContext(ctx context.Context, id string) (*store.MediaRow, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	job := s.queueMedia(id)
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-job.done:
		if job.err != nil {
			return nil, job.err
		}
		row := *job.row
		return &row, nil
	}
}

func (s *Service) beginMediaFetch(messageID string) (*mediaFetchJob, bool) {
	s.mediaFetchMu.Lock()
	defer s.mediaFetchMu.Unlock()
	if s.mediaFetchJobs == nil {
		s.mediaFetchJobs = make(map[string]*mediaFetchJob)
	}
	if job, ok := s.mediaFetchJobs[messageID]; ok {
		return job, false
	}
	job := &mediaFetchJob{done: make(chan struct{})}
	s.mediaFetchJobs[messageID] = job
	return job, true
}

func (s *Service) finishMediaFetch(messageID string, job *mediaFetchJob, row *store.MediaRow, err error) {
	s.mediaFetchMu.Lock()
	defer s.mediaFetchMu.Unlock()
	delete(s.mediaFetchJobs, messageID)
	job.row, job.err = row, err
	close(job.done)
}

func (s *Service) fetchMedia(messageID string) (*store.MediaRow, error) {
	if s.mediaRetryActive(messageID) {
		return nil, ErrMediaRetryPending
	}
	row, err := s.store.MediaByMessage(messageID)
	if err != nil {
		return nil, err
	}
	if row.Status == "ready" && row.Path.Valid {
		if _, err := os.Stat(row.Path.String); err == nil {
			return row, nil
		}
	}

	dl, err := s.mediaDownloadable(messageID)
	if err != nil {
		return nil, err
	}

	return s.downloadMediaAttempt(messageID, row.ChatID, dl, true)
}
func (s *Service) mediaFetchResult(messageID string) (*store.MediaRow, error) {
	row, err := s.store.MediaByMessage(messageID)
	if err != nil {
		return nil, err
	}
	if row.Status != "ready" || !row.Path.Valid {
		if row.Error.Valid && row.Error.String != "" {
			return nil, errors.New(row.Error.String)
		}
		if row.Status == "pending" {
			return nil, ErrMediaRetryPending
		}
		return nil, errors.New("media download did not become ready")
	}
	return row, nil
}

func (s *Service) RetryMedia(messageID string) error {
	job, leader := s.beginMediaFetch(messageID)
	if !leader {
		return nil
	}
	// The pending receipt guards the asynchronous refresh. If sending it
	// fails, keep ownership until the fallback download has finished.
	if s.mediaRetryActive(messageID) {
		s.finishMediaFetch(messageID, job, nil, ErrMediaRetryPending)
		return nil
	}
	dl, err := s.mediaDownloadable(messageID)
	if err == nil {
		err = s.store.MediaPending(messageID)
	}
	if err != nil {
		s.finishMediaFetch(messageID, job, nil, err)
		return err
	}
	if s.requestMediaRetry(messageID, dl) {
		result, fetchErr := s.mediaFetchResult(messageID)
		s.finishMediaFetch(messageID, job, result, fetchErr)
		return nil
	}
	row, err := s.store.MediaByMessage(messageID)
	if err != nil {
		s.finishMediaFetch(messageID, job, nil, err)
		return err
	}
	s.scheduleMedia(func() {
		result, fetchErr := s.downloadMediaAttempt(messageID, row.ChatID, dl, false)
		s.finishMediaFetch(messageID, job, result, fetchErr)
	})
	return nil
}
