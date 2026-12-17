package whatsapp

import (
	"context"
	"encoding/base64"
	"errors"
	"log"
	"sync"
	"time"

	"github.com/skip2/go-qrcode"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store/sqlstore"
	waLog "go.mau.fi/whatsmeow/util/log"

	buspkg "wisp/internal/events"
	"wisp/internal/model"
	"wisp/internal/store"
)

const (
	defaultInitialChatLimit       = 10
	defaultInitialMessagesPerChat = 50
)

type Service struct {
	readSyncMu     sync.Mutex
	readRecoveryMu sync.Mutex
	readRecovery   readRecoveryState
	readWake       chan struct{}
	readTransport  readSyncTransport
	readBackoffMu  sync.Mutex
	readBackoff    map[int64]*readSyncBackoff

	outgoingMu             sync.Mutex
	outgoingPending        map[string]chan struct{}
	sender                 messageTransport
	reactionSendMu         sync.Mutex
	mu                     sync.RWMutex
	status                 model.Status
	client                 *whatsmeow.Client
	container              *sqlstore.Container
	store                  *store.Store
	bus                    *buspkg.Bus
	lastEvent, lastMessage time.Time
	historyMu              sync.Mutex
	historyWait            map[string][]chan struct{}
	initialChatLimit       int
	initialMessagesPerChat int
	groupMu                sync.RWMutex
	groupNames             map[string]string
	mediaMu                sync.Mutex
	readCursor             int64 // owned by the read-sync worker
	mediaSlots             chan struct{}
	backgroundSlots        chan struct{}
	mediaFetchMu           sync.Mutex
	mediaFetchJobs         map[string]*mediaFetchJob
	mediaQueue             []func()
	mediaWorkers           int
	mediaRecent            map[string]recentMedia
	mediaRetryPending      map[string]*mediaRetryAttempt
	mediaIO                mediaTransport
	mediaRoot              string
	maxMediaBytes          int64
	rootCtx                context.Context
	historyImportMu        sync.Mutex
	bootstrapNewChats      int
	initialSyncMu          sync.Mutex
	initialSyncGeneration  uint64
}

type Options struct {
	MediaDir               string
	MaxMediaMB             int
	InitialChatLimit       int
	InitialMessagesPerChat int
}

func New(st *store.Store, b *buspkg.Bus, o Options) *Service {
	if o.MediaDir == "" {
		o.MediaDir = "/data/media"
	}
	if o.MaxMediaMB < 1 {
		o.MaxMediaMB = 100
	}
	if o.InitialChatLimit < 1 {
		o.InitialChatLimit = defaultInitialChatLimit
	}
	if o.InitialMessagesPerChat < 1 {
		o.InitialMessagesPerChat = defaultInitialMessagesPerChat
	}
	return &Service{mediaSlots: make(chan struct{}, 3), backgroundSlots: make(chan struct{}, 2), readWake: make(chan struct{}, 1), readBackoff: make(map[int64]*readSyncBackoff), status: model.Status{State: "starting"}, store: st, bus: b, historyWait: make(map[string][]chan struct{}), groupNames: make(map[string]string), mediaRecent: make(map[string]recentMedia), mediaRetryPending: make(map[string]*mediaRetryAttempt), mediaRoot: o.MediaDir, maxMediaBytes: int64(o.MaxMediaMB) * 1024 * 1024, initialChatLimit: o.InitialChatLimit, initialMessagesPerChat: o.InitialMessagesPerChat}
}
func (s *Service) Status() model.Status { s.mu.RLock(); defer s.mu.RUnlock(); return s.status }
func (s *Service) set(p model.Status) {
	s.mu.Lock()
	previous := s.status.State
	s.status = p
	s.lastEvent = time.Now()
	s.mu.Unlock()
	if previous != p.State {
		log.Printf("[whatsapp] event=state_changed from=%q to=%q", previous, p.State)
	}
	s.bus.Publish(buspkg.Event{Type: "connection", Data: p})
}
func (s *Service) setSync(syncing bool, phase string) {
	s.mu.Lock()
	s.status.Syncing = syncing
	s.status.SyncPhase = phase
	s.lastEvent = time.Now()
	p := s.status
	s.mu.Unlock()
	s.bus.Publish(buspkg.Event{Type: "connection", Data: p})
}
func (s *Service) Start(ctx context.Context, path string) error {
	s.rootCtx = ctx
	log.Printf("[wisp] bootstrap limits chats=%d messages_per_chat=%d\n", s.initialChatLimit, s.initialMessagesPerChat)
	c, e := sqlstore.New(ctx, "sqlite3", "file:"+path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(10000)", waLog.Stdout("WA-DB", "INFO", true))
	if e != nil {
		return e
	}
	d, e := c.GetFirstDevice(ctx)
	if e != nil {
		return e
	}
	cl := whatsmeow.NewClient(d, waLog.Stdout("WA", "INFO", true))
	s.container = c
	s.client = cl
	go s.runReadSync(ctx)
	cl.AddEventHandler(s.handle)
	if cl.Store.ID == nil {
		if e = s.startPairing(ctx); e != nil {
			return e
		}
	} else if e = cl.Connect(); e != nil {
		return e
	}
	return nil
}
func (s *Service) startPairing(ctx context.Context) error {
	s.historyImportMu.Lock()
	s.bootstrapNewChats = 0
	s.historyImportMu.Unlock()
	s.mu.Lock()
	s.status.InitialBootstrap = true
	s.mu.Unlock()
	qr, err := s.client.GetQRChannel(ctx)
	if err != nil {
		return err
	}
	if err = s.client.ConnectContext(ctx); err != nil {
		return err
	}
	go func() {
		for q := range qr {
			switch q.Event {
			case "code":
				png, _ := qrcode.Encode(q.Code, qrcode.Medium, 320)
				uri := "data:image/png;base64," + base64.StdEncoding.EncodeToString(png)
				s.set(model.Status{State: "waiting_for_qr", QR: &uri, InitialBootstrap: true})
			case "success":
				s.set(model.Status{State: "authenticating", InitialBootstrap: true})
			}
		}
	}()
	return nil
}

func (s *Service) Reconnect(ctx context.Context) error {
	if s.client == nil {
		return errors.New("WhatsApp client is not initialized")
	}
	s.set(model.Status{State: "reconnecting"})
	if s.client.IsConnected() {
		s.client.ResetConnection()
		return nil
	}
	if err := s.client.ConnectContext(ctx); err != nil {
		msg := err.Error()
		s.set(model.Status{State: "error", Error: &msg})
		return err
	}
	return nil
}

func (s *Service) LogoutAndPair(ctx context.Context) error {
	if s.client == nil {
		return errors.New("WhatsApp client is not initialized")
	}
	s.readSyncMu.Lock()
	defer s.readSyncMu.Unlock()
	// Never carry pending reads into a newly linked WhatsApp account.
	s.resetReadRecovery()
	if err := s.store.CancelReadSync(); err != nil {
		return err
	}
	s.set(model.Status{State: "disconnecting"})
	if err := s.client.Logout(ctx); err != nil {
		msg := err.Error()
		s.set(model.Status{State: "error", Error: &msg})
		return err
	}
	pairCtx := s.rootCtx
	if pairCtx == nil {
		pairCtx = context.Background()
	}
	return s.startPairing(pairCtx)
}

func (s *Service) Close() {
	if s.client != nil {
		s.client.Disconnect()
	}
	if s.container != nil {
		s.container.Close()
	}
}

func (s *Service) Health() (string, *time.Time, *time.Time) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var e, m *time.Time
	if !s.lastEvent.IsZero() {
		x := s.lastEvent
		e = &x
	}
	if !s.lastMessage.IsZero() {
		x := s.lastMessage
		m = &x
	}
	return s.status.State, e, m
}
