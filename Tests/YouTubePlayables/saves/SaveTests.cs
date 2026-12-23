// Сценарии облачных сохранений. Ответы YouTube приходят в те же методы, что зовёт YTGameRunnerYG.
// Результат - JSON в stdout, его читает saves.test.mjs.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using YG;
using Cloud = YG.YTGameBridgeYG;

internal static class SaveTests
{
    private const string Good = "YG2YT:1\n{\"idSave\":7,\"gameSaveJson\":\"abc\"}\n{\"s\":1}";
    private const string Broken = "YG2YT:1\n{\"idSave\":7,\"gameSa\n{\"s\":1}";

    private static readonly Dictionary<string, Action> tests = new()
    {
        ["обычное сохранение читается, формат из трёх строк не изменился"] = () =>
        {
            Start(Good);
            Equal(7, YG2.saves.idSave);
            Equal("abc", YG2.saves.gameSaveJson);
            Equal(false, YG2.isFirstGameSession);
            Save();
            Equal(Good, Cloud.cloud);
        },
        ["пустое облако - первая сессия, сохранять можно"] = () =>
        {
            Start("");
            Equal(true, YG2.isFirstGameSession);
            Save();
            Equal(1, Cloud.saves.Count);
        },
        ["сохранение без заголовка (до платформы) читается"] = () =>
        {
            Start("{\"idSave\":3}");
            Equal(3, YG2.saves.idSave);
        },
        ["облако не прочиталось: до повтора ничего не затирается, даже на паузе"] = () =>
        {
            Start(Broken);
            Equal(false, YG2.isFirstGameSession);
            Save();
            YTGameSaveYG.Flush(true);
            Equal(0, Cloud.saves.Count);
            Equal(Broken, Cloud.cloud);
        },
        ["повтор прочитался: возвращается настоящий прогресс"] = () =>
        {
            Start(Broken);
            Retry(Good);
            Equal(7, YG2.saves.idSave);
            Equal(1, YG2.dataEvents);
            Equal("", YTGameYG.unreadableCloudSave);
        },
        ["повтор не помог: новый прогресс сохраняется вместе с копией прежнего"] = () =>
        {
            StartTwiceBroken();
            Equal("new", YG2.saves.gameSaveJson);
            Equal(0, YG2.dataEvents);
            Equal(1, Cloud.saves.Count);
            Equal(Broken, YTGameYG.unreadableCloudSave);
            Equal(1, Cloud.errors.Count);
        },
        ["следующий запуск: прогресс и копия на месте, копия переживает сохранения"] = () =>
        {
            StartTwiceBroken();
            string saved = Cloud.cloud;
            Reset();
            Start(saved);
            Equal("new", YG2.saves.gameSaveJson);
            Equal(Broken, YTGameYG.unreadableCloudSave);
            Save();
            Equal(saved, Cloud.cloud);
        },
        ["ClearUnreadableCloudSave убирает копию из облака"] = () =>
        {
            StartTwiceBroken();
            YTGameYG.ClearUnreadableCloudSave();
            Tick();
            Equal("", YTGameYG.unreadableCloudSave);
            Equal(3, Cloud.cloud.Split('\n').Length);
        },
        ["копии не вкладываются друг в друга"] = () =>
        {
            StartTwiceBroken();
            string copy = Cloud.cloud.Split('\n')[3];
            Reset();
            Start(Broken + "\n" + copy);
            Retry(Broken + "\n" + copy);
            Equal(Broken, YTGameYG.unreadableCloudSave);
        },
        ["таймаут, затем нечитаемый ответ: остаётся ещё один повтор"] = () =>
        {
            Init(new { inEnv = true, loaded = false, data = "", error = "TIMEOUT" });
            Load(Broken);
            Tick();
            Equal(0, Cloud.saves.Count);
            Retry(Broken);
            Tick();
            Equal(Broken, YTGameYG.unreadableCloudSave);
        },
        ["копия точная: не JSON, переводы строк, кириллица"] = () =>
        {
            const string junk = "привет\r\n<html>\n";
            Start(junk);
            Retry(junk);
            Tick();
            Equal(junk, YTGameYG.unreadableCloudSave);
        },
        ["ответ null - нечитаемый"] = () =>
        {
            Start("null");
            Equal(false, YTGameSaveYG.IsLoaded);
        },
        ["копия не помещается в 3 МиБ: прогресс сохраняется без неё"] = () =>
        {
            string big = "x" + new string('y', 2_500_000);
            Start(big);
            Retry(big);
            YG2.saves.gameSaveJson = "p";
            Tick();
            Equal(1, Cloud.saves.Count);
            Equal(3, Cloud.cloud.Split('\n').Length);
            Equal("", YTGameYG.unreadableCloudSave);
        },
        ["частые сохранения склеиваются, на паузе уходят сразу"] = () =>
        {
            Start(Good);
            Save();
            YTGameSaveYG.Request();
            YTGameSaveYG.Tick();
            Equal(1, Cloud.saves.Count);
            YTGameSaveYG.Flush(true);
            Equal("False,True", string.Join(",", Cloud.saves));
        },
        ["отказ saveData: повтор через 5 с уже со свежими данными"] = () =>
        {
            Start(Good);
            Save();
            YTGameSaveYG.OnSaveComplete("API_UNAVAILABLE");
            YG2.saves.gameSaveJson = "fresh";
            Tick(4.9f);
            Equal(1, Cloud.saves.Count);
            Tick(0.2f);
            Equal(2, Cloud.saves.Count);
            Equal(true, Cloud.cloud.Contains("fresh"));
        },
        ["SaveProgress(callback) получает настоящий ответ saveData"] = () =>
        {
            var answers = new List<bool>();
            new PlatformYG2().SaveCloud(answers.Add);
            Equal("False", string.Join(",", answers));      // облако ещё не прочитано
            Start(Good);
            new PlatformYG2().SaveCloud(answers.Add);
            Tick();
            Equal(1, answers.Count);
            YTGameSaveYG.OnSaveComplete("");
            Equal("False,True", string.Join(",", answers));
            new PlatformYG2().SaveCloud(answers.Add);
            Tick();
            YTGameSaveYG.OnSaveComplete("API_UNAVAILABLE");
            Equal("False,True,False", string.Join(",", answers));
        },
        ["сохранение больше 3 МиБ не отправляется, игра получает отказ"] = () =>
        {
            var answers = new List<bool>();
            Start(Good);
            YG2.saves.gameSaveJson = new string('z', 3 * 1024 * 1024);
            new PlatformYG2().SaveCloud(answers.Add);
            Tick();
            Equal(0, Cloud.saves.Count);
            Equal("False", string.Join(",", answers));
            Equal(1, Cloud.errors.Count);
        },
    };

    private static void StartTwiceBroken()
    {
        Start(Broken);
        YG2.saves.gameSaveJson = "new";
        Retry(Broken);
        Tick();
    }

    /// <summary>Запуск игры, loadData вернул data.</summary>
    private static void Start(string data)
    {
        Cloud.cloud = data;
        Init(new { inEnv = true, loaded = true, data });
    }

    private static void Init(object response) => Call(typeof(PlatformYG2), "OnYTInitComplete", JsonSerializer.Serialize(response));
    private static void Load(string data) => Call(typeof(PlatformYG2), "OnYTLoadComplete", JsonSerializer.Serialize(new { ok = true, data }));

    /// <summary>Платформа сама повторяет loadData, YouTube отвечает data.</summary>
    private static void Retry(string data)
    {
        int loads = Cloud.loads;
        YTGameRunnerYG.inst.retry();
        Equal(loads + 1, Cloud.loads);
        Load(data);
    }

    private static void Save() { YTGameSaveYG.Request(); Tick(); }
    private static void Tick(float seconds = 100) { UnityEngine.Time.realtimeSinceStartup += seconds; YTGameSaveYG.Tick(); }

    private static void Call(Type type, string method, params object[] args) =>
        type.GetMethod(method, BindingFlags.NonPublic | BindingFlags.Static).Invoke(null, args);

    /// <summary>Новый запуск страницы: статические поля как при старте.</summary>
    private static void Reset()
    {
        Call(typeof(PlatformYG2), "IsolateLocalStorage");
        Call(typeof(YTGameSaveYG), "ResetStatic");
        YG2.saves = new SavesYG();
        YG2.isSDKEnabled = YG2.isFirstGameSession = false;
        YG2.dataEvents = 0;
        YTGameRunnerYG.inst.retry = null;
        UnityEngine.Time.realtimeSinceStartup = 0;
        Cloud.cloud = "";
        Cloud.loads = 0;
        Cloud.saves.Clear();
        Cloud.errors.Clear();
    }

    private static void Equal<T>(T expected, T actual)
    {
        if (!EqualityComparer<T>.Default.Equals(expected, actual))
            throw new Exception($"ожидалось <{expected}>, получено <{actual}>");
    }

    private static void Main()
    {
        Console.OutputEncoding = new System.Text.UTF8Encoding(false);
        Console.Out.Write(JsonSerializer.Serialize(tests.Select(test =>
        {
            Reset();
            try { test.Value(); return new { name = test.Key, error = "" }; }
            catch (Exception e) { return new { name = test.Key, error = e.ToString() }; }
        }).ToArray()));
    }
}
