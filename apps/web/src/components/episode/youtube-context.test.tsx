import { describe, it, expect, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";

import {
  YouTubeProvider,
  useYouTube,
  useYouTubeOptional,
} from "./youtube-context";

// Test component that uses the hooks
function TestConsumer() {
  const { isReady, seekTo, setPlayer } = useYouTube();
  return (
    <div>
      <span data-testid="is-ready">{isReady.toString()}</span>
      <button onClick={() => seekTo(100)}>Seek</button>
      <button
        onClick={() =>
          setPlayer({
            seekTo: vi.fn(),
            playVideo: vi.fn(),
          } as unknown as YT.Player)
        }
      >
        Set Player
      </button>
    </div>
  );
}

function OptionalTestConsumer() {
  const context = useYouTubeOptional();
  return (
    <div>
      <span data-testid="has-context">{(context !== null).toString()}</span>
    </div>
  );
}

describe("YouTubeProvider", () => {
  it("provides context to children", () => {
    render(
      <YouTubeProvider>
        <TestConsumer />
      </YouTubeProvider>
    );

    expect(screen.getByTestId("is-ready")).toHaveTextContent("false");
  });

  it("starts with isReady as false", () => {
    render(
      <YouTubeProvider>
        <TestConsumer />
      </YouTubeProvider>
    );

    expect(screen.getByTestId("is-ready")).toHaveTextContent("false");
  });

  it("sets isReady to true when player is set", () => {
    render(
      <YouTubeProvider>
        <TestConsumer />
      </YouTubeProvider>
    );

    const setPlayerButton = screen.getByText("Set Player");
    act(() => {
      setPlayerButton.click();
    });

    expect(screen.getByTestId("is-ready")).toHaveTextContent("true");
  });

  it("passes start time to registered callback when seeking before player ready", () => {
    const mockStartPlayback = vi.fn();

    function TestWithPendingSeek() {
      const { seekTo, registerStartPlayback, isReady } = useYouTube();
      registerStartPlayback(mockStartPlayback);
      return (
        <div>
          <span data-testid="is-ready">{isReady.toString()}</span>
          <button onClick={() => seekTo(150)}>Seek First</button>
        </div>
      );
    }

    render(
      <YouTubeProvider>
        <TestWithPendingSeek />
      </YouTubeProvider>
    );

    // Seek before player is ready
    const seekButton = screen.getByText("Seek First");
    act(() => {
      seekButton.click();
    });

    // Should have called startPlayback with the start time
    // YouTubeEmbed will use this to set playerVars.start
    expect(mockStartPlayback).toHaveBeenCalledWith(150);
  });

  it("calls seekTo and playVideo when player is ready", () => {
    const mockSeekTo = vi.fn();
    const mockPlayVideo = vi.fn();
    const mockPlayer = {
      seekTo: mockSeekTo,
      playVideo: mockPlayVideo,
    } as unknown as YT.Player;

    function TestWithSeek() {
      const { seekTo, setPlayer } = useYouTube();
      return (
        <div>
          <button onClick={() => setPlayer(mockPlayer)}>Set Player</button>
          <button onClick={() => seekTo(200)}>Seek</button>
        </div>
      );
    }

    render(
      <YouTubeProvider>
        <TestWithSeek />
      </YouTubeProvider>
    );

    // Set player first
    act(() => {
      screen.getByText("Set Player").click();
    });

    // Then seek
    act(() => {
      screen.getByText("Seek").click();
    });

    expect(mockSeekTo).toHaveBeenCalledWith(200, true);
    expect(mockPlayVideo).toHaveBeenCalled();
  });
});

describe("useYouTube", () => {
  it("throws error when used outside provider", () => {
    // Suppress console.error for this test
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => {
      render(<TestConsumer />);
    }).toThrow("useYouTube must be used within YouTubeProvider");

    consoleSpy.mockRestore();
  });
});

describe("useYouTubeOptional", () => {
  it("returns null when used outside provider", () => {
    render(<OptionalTestConsumer />);

    expect(screen.getByTestId("has-context")).toHaveTextContent("false");
  });

  it("returns context when used inside provider", () => {
    render(
      <YouTubeProvider>
        <OptionalTestConsumer />
      </YouTubeProvider>
    );

    expect(screen.getByTestId("has-context")).toHaveTextContent("true");
  });
});

describe("registerStartPlayback", () => {
  it("calls registered callback with timestamp when seekTo is called without player", () => {
    const mockStartPlayback = vi.fn();

    function TestWithRegister() {
      const { seekTo, registerStartPlayback } = useYouTube();
      // Register the callback
      registerStartPlayback(mockStartPlayback);
      return (
        <div>
          <button onClick={() => seekTo(100)}>Seek Without Player</button>
        </div>
      );
    }

    render(
      <YouTubeProvider>
        <TestWithRegister />
      </YouTubeProvider>
    );

    // Seek without player being ready
    act(() => {
      screen.getByText("Seek Without Player").click();
    });

    // Should have called the registered callback with the timestamp
    expect(mockStartPlayback).toHaveBeenCalledWith(100);
  });

  it("does not call registered callback when player is already ready", () => {
    const mockStartPlayback = vi.fn();
    const mockSeekTo = vi.fn();
    const mockPlayVideo = vi.fn();
    const mockPlayer = {
      seekTo: mockSeekTo,
      playVideo: mockPlayVideo,
    } as unknown as YT.Player;

    function TestWithPlayer() {
      const { seekTo, setPlayer, registerStartPlayback } = useYouTube();
      registerStartPlayback(mockStartPlayback);
      return (
        <div>
          <button onClick={() => setPlayer(mockPlayer)}>Set Player</button>
          <button onClick={() => seekTo(100)}>Seek</button>
        </div>
      );
    }

    render(
      <YouTubeProvider>
        <TestWithPlayer />
      </YouTubeProvider>
    );

    // Set player first
    act(() => {
      screen.getByText("Set Player").click();
    });

    // Then seek
    act(() => {
      screen.getByText("Seek").click();
    });

    // Should NOT have called the start callback since player exists
    expect(mockStartPlayback).not.toHaveBeenCalled();
    // But should have called seekTo on the player
    expect(mockSeekTo).toHaveBeenCalledWith(100, true);
  });

  it("passes start time to startPlayback callback when player not ready", () => {
    const mockStartPlayback = vi.fn();

    function TestPendingWithStartPlayback() {
      const { seekTo, registerStartPlayback } = useYouTube();
      registerStartPlayback(mockStartPlayback);
      return (
        <div>
          <button onClick={() => seekTo(250)}>Seek First</button>
        </div>
      );
    }

    render(
      <YouTubeProvider>
        <TestPendingWithStartPlayback />
      </YouTubeProvider>
    );

    // Seek before player is ready
    act(() => {
      screen.getByText("Seek First").click();
    });

    // Should have called startPlayback with the timestamp
    // This allows YouTubeEmbed to create the player with playerVars.start
    expect(mockStartPlayback).toHaveBeenCalledWith(250);
  });
});

describe("33.28: minuto pedido antes de o player responder (modo iframe)", () => {
  function makePlayer() {
    return {
      seekTo: vi.fn(),
      playVideo: vi.fn(),
      cueVideoById: vi.fn(),
      getPlayerState: vi.fn(() => 5), // CUED
    };
  }

  function Harness({ player }: { player: ReturnType<typeof makePlayer> }) {
    const { seekTo, positionAt, setPlayer } = useYouTube();
    return (
      <div>
        <button onClick={() => seekTo(300)}>Seek</button>
        <button onClick={() => positionAt(120, "vid1")}>Position</button>
        <button onClick={() => setPlayer(player as unknown as YT.Player)}>Ready</button>
      </div>
    );
  }

  function setup() {
    const player = makePlayer();
    render(
      <YouTubeProvider>
        <Harness player={player} />
      </YouTubeProvider>
    );
    const click = (name: string) => act(() => screen.getByText(name).click());
    return { player, click };
  }

  it("clique antes de o player responder fica pendente e é aplicado quando ele fica pronto", () => {
    const { player, click } = setup();

    click("Seek");
    expect(player.seekTo).not.toHaveBeenCalled();

    click("Ready");
    expect(player.seekTo).toHaveBeenCalledWith(300, true);
    expect(player.playVideo).toHaveBeenCalledTimes(1);
  });

  it("o último clique pendente vale", () => {
    const player = makePlayer();
    function TwoClicks() {
      const { seekTo, setPlayer } = useYouTube();
      return (
        <div>
          <button onClick={() => seekTo(10)}>A</button>
          <button onClick={() => seekTo(20)}>B</button>
          <button onClick={() => setPlayer(player as unknown as YT.Player)}>Ready</button>
        </div>
      );
    }
    render(
      <YouTubeProvider>
        <TwoClicks />
      </YouTubeProvider>
    );
    act(() => screen.getByText("A").click());
    act(() => screen.getByText("B").click());
    act(() => screen.getByText("Ready").click());

    expect(player.seekTo).toHaveBeenCalledTimes(1);
    expect(player.seekTo).toHaveBeenCalledWith(20, true);
  });

  it("posição (?t=) pendente é aplicada sem tocar quando o player fica pronto", () => {
    const { player, click } = setup();

    click("Position");
    click("Ready");

    expect(player.cueVideoById).toHaveBeenCalledWith({ videoId: "vid1", startSeconds: 120 });
    expect(player.playVideo).not.toHaveBeenCalled();
    expect(player.seekTo).not.toHaveBeenCalled();
  });

  it("posição com o player pronto posiciona sem tocar", () => {
    const { player, click } = setup();

    click("Ready");
    click("Position");

    expect(player.cueVideoById).toHaveBeenCalledWith({ videoId: "vid1", startSeconds: 120 });
    expect(player.playVideo).not.toHaveBeenCalled();
  });

  it("clique feito depois da posição pendente prevalece", () => {
    const { player, click } = setup();

    click("Position");
    click("Seek");
    click("Ready");

    expect(player.seekTo).toHaveBeenCalledWith(300, true);
    expect(player.playVideo).toHaveBeenCalled();
    expect(player.cueVideoById).not.toHaveBeenCalled();
  });

  it("posição pedida depois de um clique não para o vídeo", () => {
    const { player, click } = setup();

    click("Ready");
    click("Seek");
    click("Position");

    expect(player.cueVideoById).not.toHaveBeenCalled();
  });

  it.each([
    ["PLAYING", 1],
    ["BUFFERING", 3],
  ])("posição pendente é descartada se o visitante já deu play no <iframe> (%s)", (_name, state) => {
    const { player, click } = setup();
    player.getPlayerState.mockReturnValue(state);

    click("Position");
    click("Ready");

    expect(player.cueVideoById).not.toHaveBeenCalled();
  });

  it("player sumiu (aba Áudio): clique fica pendente e é aplicado no setPlayer seguinte", () => {
    const oldPlayer = makePlayer();
    const newPlayer = makePlayer();
    function WithClear() {
      const { seekTo, setPlayer, clearPlayer, isReady } = useYouTube();
      return (
        <div>
          <span data-testid="ready">{String(isReady)}</span>
          <button onClick={() => setPlayer(oldPlayer as unknown as YT.Player)}>Old</button>
          <button onClick={() => clearPlayer()}>Gone</button>
          <button onClick={() => seekTo(42)}>Seek</button>
          <button onClick={() => setPlayer(newPlayer as unknown as YT.Player)}>New</button>
        </div>
      );
    }
    render(
      <YouTubeProvider>
        <WithClear />
      </YouTubeProvider>
    );
    const click = (name: string) => act(() => screen.getByText(name).click());

    click("Old");
    click("Gone");
    expect(screen.getByTestId("ready")).toHaveTextContent("false");

    click("Seek");
    expect(oldPlayer.seekTo).not.toHaveBeenCalled();
    expect(newPlayer.seekTo).not.toHaveBeenCalled();

    click("New");
    expect(newPlayer.seekTo).toHaveBeenCalledWith(42, true);
    expect(newPlayer.playVideo).toHaveBeenCalled();
    expect(oldPlayer.seekTo).not.toHaveBeenCalled();
  });

  it("erro do player ao aplicar o pendente não quebra o setPlayer", () => {
    const { player, click } = setup();
    player.seekTo.mockImplementation(() => {
      throw new TypeError("contentWindow is null");
    });

    click("Seek");
    expect(() => click("Ready")).not.toThrow();
  });

  it("player sem <iframe> (aba Áudio) não quebra o clique", () => {
    const player = makePlayer();
    player.seekTo.mockImplementation(() => {
      throw new TypeError("contentWindow is null");
    });
    const { click } = (() => {
      render(
        <YouTubeProvider>
          <Harness player={player} />
        </YouTubeProvider>
      );
      return { click: (name: string) => act(() => screen.getByText(name).click()) };
    })();

    click("Ready");
    expect(() => click("Seek")).not.toThrow();
  });
});
