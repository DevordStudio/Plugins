// Имитация Unity, ядра YG2 и моста: ровно то, что нужно файлам платформы для компиляции.
// Настоящие из пакета: YT_SaveData, YT_BasicAPI, YT_GameAPI, Storage_ytPlatform.
using System;
using System.Collections.Generic;
using System.Text.Json;

namespace UnityEngine
{
    public enum RuntimeInitializeLoadType { SubsystemRegistration, BeforeSceneLoad }

    public class RuntimeInitializeOnLoadMethodAttribute : Attribute
    {
        public RuntimeInitializeOnLoadMethodAttribute(RuntimeInitializeLoadType type) { }
    }

    public class Object
    {
        public static implicit operator bool(Object value) => value != null;
    }

    public class GameObject : Object
    {
        public string name;
        public T AddComponent<T>() where T : new() => new T();
    }

    public static class Mathf
    {
        public static float Max(float a, float b) => Math.Max(a, b);
        public static float Min(float a, float b) => Math.Min(a, b);
    }

    public static class Time { public static float realtimeSinceStartup, timeScale; }
    public static class AudioListener { public static float volume; public static bool pause; }
    public enum CursorLockMode { None, Locked }
    public static class Cursor { public static CursorLockMode lockState; public static bool visible; }

    public static class Debug
    {
        public static void LogError(object message) => Console.Error.WriteLine("E " + message);
        public static void LogWarning(object message) => Console.Error.WriteLine("W " + message);
        public static void LogException(Exception e) => Console.Error.WriteLine("X " + e);
    }

    // Как и JsonUtility: поля, а не свойства; битый JSON - исключение
    public static class JsonUtility
    {
        private static readonly JsonSerializerOptions options = new() { IncludeFields = true };
        public static T FromJson<T>(string json) => JsonSerializer.Deserialize<T>(json, options);
        public static string ToJson(object value) => JsonSerializer.Serialize(value, value.GetType(), options);
    }
}

namespace YG
{
    public interface IPlatformsYG2 { }

    public class SavesYG { public int idSave; public string gameSaveJson = ""; }

    public class PlatformInfo
    {
        public bool ytPauseOnlyByYouTube, ytPauseMainLoop, ytLocalSavesOutsideYouTube, ytGameReadyOnInput;
        public float ytGameReadyInputTimeout, ytSaveInterval = 1;
    }

    public class InfoYG
    {
        public class BasicSettings { public bool syncInitSDK = true, autoPauseGame, editTimeScale; }
        public class StorageSettings { public bool saveLocal, saveCloud; }

        public BasicSettings Basic = new();
        public StorageSettings Storage = new();
        public PlatformInfo platformInfo = new();
    }

    public static class YG2
    {
        public static SavesYG saves = new();
        public static InfoYG infoYG = new();
        public static bool isSDKEnabled, isFirstGameSession, isPauseGame, nowAdsShow;
        public static Action<bool> onPauseGame;
        public static int dataEvents;   // onGetSDKData: игра перечитывает сохранения

        public static void Message(string message) => Console.Error.WriteLine("  " + message);
        public static void SetDefaultSaves() => saves = new SavesYG { idSave = saves.idSave };
        public static void PauseGame(bool pause) => isPauseGame = pause;
        public static void SyncInitialization() { Insides.YGInsides.LoadProgress(); isSDKEnabled = true; }
    }

    public class PauseGameYG : UnityEngine.Object
    {
        public static PauseGameYG inst;
        public void PauseDisabled() { }
        public void Setup(params object[] args) { }
    }

    public class YTGameRunnerYG : UnityEngine.Object
    {
        public const string OBJECT_NAME = "YTGameYG";
        public static readonly YTGameRunnerYG inst = new();
        public Action retry;
        public float retryDelay;

        public static YTGameRunnerYG Create() => inst;
        public void ScheduleLoadRetry(float delay, Action action) { retryDelay = delay; retry = action; }
        public void ApplyAudio() { }
    }

    /// <summary>Облако YouTube: последний saveData - то, что вернёт следующий loadData.</summary>
    internal static class YTGameBridgeYG
    {
        public static string cloud;
        public static int loads;
        public static readonly List<bool> saves = new();    // immediate каждого saveData
        public static readonly List<string> errors = new();

        public static bool IsAvailable => true;
        public static void Init(string receiver, bool pauseMainLoop, bool localSaves) { }
        public static bool IsInPlayablesEnv() => true;
        public static bool IsAudioEnabled() => true;
        public static bool IsPointerLocked() => false;
        public static void GameReady(bool waitForInput, float timeout) { }
        public static void LoadData() => loads++;
        public static void SaveData(string data, bool immediate) { cloud = data; saves.Add(immediate); }
        public static void LogError(string message) => errors.Add(message);
        public static void LogWarning(string message) => Console.Error.WriteLine("W " + message);
        public static void SendScore(long value) { }
        public static void OpenContent(string id, bool isPlayable) { }
        public static void IsolateLocalStorage() { }
    }
}

namespace YG.Insides
{
    public static class YGInsides
    {
        public static void LoadProgress()
        {
            new PlatformYG2().LoadCloud();
            if (YG2.saves.idSave > 0) YG2.dataEvents++;
        }

        public static void SaveLocal() { }
        public static void LoadLocal() { }
    }
}
